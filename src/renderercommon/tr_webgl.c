/*
 * ET: Legacy
 * Copyright (C) 2012-2024 ET:Legacy team <mail@etlegacy.com>
 *
 * This file is part of ET: Legacy - http://www.etlegacy.com
 *
 * ET: Legacy is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * ET: Legacy is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with ET: Legacy. If not, see <http://www.gnu.org/licenses/>.
 */
/**
 * @file tr_webgl.c
 * @brief WebGL2 backend for the vanilla renderer (see tr_webgl.h)
 */

#ifdef __EMSCRIPTEN__

#define WGL_IMPLEMENTATION

#include <GLES3/gl3.h>
#include <emscripten/html5.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "tr_webgl.h"

// Fixed-function enums (not in the GLES headers)
#define FF_QUADS                0x0007
#define FF_POLYGON              0x0009
#define FF_MODELVIEW            0x1700
#define FF_PROJECTION           0x1701
#define FF_TEXTURE              0x1702
#define FF_VERTEX_ARRAY         0x8074
#define FF_COLOR_ARRAY          0x8076
#define FF_TEXTURE_COORD_ARRAY  0x8078
#define FF_TEXTURE_ENV_MODE     0x2200
#define FF_MODULATE             0x2100
#define FF_DECAL                0x2101
#define FF_ADD                  0x0104
#define FF_REPLACE              0x1E01
#define FF_ALPHA_TEST           0x0BC0
#define FF_FOG                  0x0B60
#define FF_FOG_DENSITY          0x0B62
#define FF_FOG_START            0x0B63
#define FF_FOG_END              0x0B64
#define FF_FOG_MODE             0x0B65
#define FF_FOG_COLOR            0x0B66
#define FF_LINEAR               0x2601
#define FF_EXP                  0x0800
#define FF_EXP2                 0x0801
#define FF_CLIP_PLANE0          0x3000
#define FF_CLAMP                0x2900
#define FF_MAX_TEXTURE_UNITS    0x84E2
#define FF_DEPTH_COMPONENT      0x1902
#define FF_RGB8                 0x8051
#define FF_LUMINANCE            0x1909
#define FF_LUMINANCE_ALPHA      0x190A
#define FF_ALPHA                0x1906
#define FF_MAX_ANISOTROPY       0x84FF
#define FF_NUM_EXTENSIONS       0x821D

#define WGL_MAX_DRAWS           16384
#define WGL_VERTEX_ARENA        (12 * 1024 * 1024)
#define WGL_INDEX_ARENA         (3 * 1024 * 1024)
#define WGL_IMMEDIATE_MAX       8192
#define WGL_STACK_DEPTH         16

enum
{
	CAP_BLEND        = 1 << 0,
	CAP_DEPTH_TEST   = 1 << 1,
	CAP_CULL_FACE    = 1 << 2,
	CAP_POLY_OFFSET  = 1 << 3,
	CAP_SCISSOR      = 1 << 4,
	CAP_STENCIL      = 1 << 5,
};

enum { ATTR_POS = 0, ATTR_COLOR = 1, ATTR_TC0 = 2, ATTR_TC1 = 3 };

/// Everything a draw needs, captured when it is recorded.
typedef struct
{
	// WebGL pipeline state
	unsigned caps;
	GLenum blendSrc, blendDst;
	GLenum depthFunc;
	GLboolean depthMask;
	GLenum cullFace;
	GLfloat polyFactor, polyUnits;
	GLfloat depthNear, depthFar;
	GLboolean colorMask[4];
	GLint viewport[4];
	GLint scissor[4];
	GLenum stencilFunc;
	GLint stencilRef;
	GLuint stencilValueMask;
	GLenum stencilFail, stencilZFail, stencilZPass;
	GLuint stencilWriteMask;
	GLuint texture[2];

	// fixed-function state, implemented in the shaders
	GLboolean texEnabled[2];
	GLenum texEnv[2];
	GLboolean alphaTest;
	GLenum alphaFunc;
	GLfloat alphaRef;
	GLboolean fog;
	GLenum fogMode;
	GLfloat fogStart, fogEnd, fogDensity;
	GLfloat fogColor[4];
	GLboolean clip;
	GLfloat clipPlane[4];         ///< eye space
	GLfloat modelview[16];
	GLfloat projection[16];
	GLfloat color[4];             ///< current color, used without a color array
	GLfloat texCoord[2];          ///< current texcoord, used without a texcoord array
} wglState_t;

typedef struct
{
	int state;
	GLenum mode;
	GLsizei count;
	int indexOffset;              ///< byte offset in the index arena, -1 = no indices
	GLint first;
	GLint posSize;
	int posOffset;
	int colorOffset;              ///< -1 = constant color
	int tc0Offset;                ///< -1 = constant texcoord
	int tc1Offset;
} wglDraw_t;

typedef struct
{
	GLint size;
	GLenum type;
	GLsizei stride;
	const void *pointer;
	GLboolean enabled;
} wglArray_t;

typedef struct
{
	GLuint program;
	int ready;                    ///< linked, and the uniforms looked up
	GLint uMvp, uEyeZ, uClip, uAlphaRef, uFogColor, uFogParams;
	int lastState;
} wglProgram_t;

static struct
{
	EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context;
	GLuint vao, vbo, ibo;

	wglState_t cur;               ///< state as the renderer set it
	int curDirty;                 ///< cur changed since the last recorded snapshot
	GLenum activeUnit;            ///< 0 or 1
	GLenum clientUnit;
	GLenum matrixMode;
	GLfloat stack[2][WGL_STACK_DEPTH][16];
	int stackDepth[2];

	wglArray_t vertexArray, colorArray, texCoordArray[2];
	int locked;
	GLint lockFirst;
	GLsizei lockCount;
	const void *lockedPosPointer; ///< position data uploaded while locked
	int lockedPosOffset;
	GLint lockedPosSize;
	const void *lockedIndexPointer;
	GLsizei lockedIndexCount;
	int lockedIndexOffset;

	// recorded batch
	wglState_t states[WGL_MAX_DRAWS];
	int numStates;
	wglDraw_t draws[WGL_MAX_DRAWS];
	int numDraws;
	unsigned char *vertexArena;
	int vertexUsed;
	unsigned char *indexArena;
	int indexUsed;

	// what WebGL currently has
	wglState_t applied;
	int appliedValid;
	GLuint appliedProgram;
	GLenum appliedUnit;
	unsigned appliedAttribs;

	// immediate mode
	GLenum immMode;
	int immCount;
	GLfloat immPos[WGL_IMMEDIATE_MAX][3];
	GLubyte immColor[WGL_IMMEDIATE_MAX][4];
	GLfloat immTc[WGL_IMMEDIATE_MAX][2];

	wglProgram_t programs[2048];
	char extensions[512];
	int anisotropy;

	// Gamma: browsers have no hardware gamma ramp, so the scene is drawn into
	// an offscreen target and mapped through the game's gamma table at present.
	GLubyte gammaTable[256][4];
	int gammaActive;              ///< table is not the identity
	int gammaUploaded;
	GLuint gammaLut;              ///< 256x1 lookup texture
	GLuint gammaProgram;
	GLint samples;                ///< MSAA samples of the default framebuffer
	GLuint sceneFbo, sceneColorRb, sceneDepthRb;   ///< render target (MSAA when samples > 0)
	GLuint resolveFbo, resolveTex;                 ///< single-sample copy that gets sampled
	GLsizei sceneWidth, sceneHeight;
	GLuint rendererFbo;           ///< framebuffer the renderer asked for (0 = screen)
	GLuint boundFbo;              ///< framebuffer actually bound
	int sceneDrawn;               ///< something was drawn to the scene target since the last present
	GLint gammaScale;             ///< uniform: part of the scene target in use, and its last pixel
	GLfloat scale;                ///< draw this much of the width and height (wgl_SetScale)
	GLfloat nextScale;
} wgl;

/// Is the scene drawn into our own target, not directly on the canvas?
#define OWN_TARGET() (wgl.gammaActive || wgl.scale < 1.f)

static const GLfloat identity[16] = { 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 };

/*
 * Matrices (column-major, like OpenGL)
 */

static void MatMul(const GLfloat *a, const GLfloat *b, GLfloat *out)
{
	GLfloat r[16];
	int     i, j;

	for (i = 0; i < 4; i++)
	{
		for (j = 0; j < 4; j++)
		{
			r[j * 4 + i] = a[i] * b[j * 4] + a[4 + i] * b[j * 4 + 1] + a[8 + i] * b[j * 4 + 2] + a[12 + i] * b[j * 4 + 3];
		}
	}
	memcpy(out, r, sizeof(r));
}

static int MatInvert(const GLfloat *m, GLfloat *out)
{
	GLfloat inv[16], det;
	int     i;

	inv[0]  = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
	inv[4]  = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
	inv[8]  = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
	inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
	inv[1]  = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
	inv[5]  = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
	inv[9]  = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
	inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
	inv[2]  = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
	inv[6]  = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
	inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
	inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
	inv[3]  = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
	inv[7]  = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
	inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
	inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];

	det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
	if (det == 0.f)
	{
		return 0;
	}
	det = 1.f / det;
	for (i = 0; i < 16; i++)
	{
		out[i] = inv[i] * det;
	}
	return 1;
}

static GLfloat *CurrentMatrix(void)
{
	return wgl.matrixMode == FF_PROJECTION ? wgl.cur.projection : wgl.cur.modelview;
}

#define DIRTY() (wgl.curDirty = 1)

/*
 * Setup
 */

static void DefaultState(wglState_t *s)
{
	memset(s, 0, sizeof(*s));
	s->blendSrc         = GL_ONE;
	s->blendDst         = GL_ZERO;
	s->depthFunc        = GL_LESS;
	s->depthMask        = GL_TRUE;
	s->cullFace         = GL_BACK;
	s->depthFar         = 1.f;
	s->colorMask[0]     = s->colorMask[1] = s->colorMask[2] = s->colorMask[3] = GL_TRUE;
	s->stencilFunc      = GL_ALWAYS;
	s->stencilValueMask = 0xffffffffu;
	s->stencilFail      = s->stencilZFail = s->stencilZPass = GL_KEEP;
	s->stencilWriteMask = 0xffffffffu;
	s->texEnv[0]        = s->texEnv[1] = FF_MODULATE;
	s->alphaFunc        = GL_ALWAYS;
	s->fogMode          = FF_EXP;
	s->fogEnd           = 1.f;
	s->fogDensity       = 1.f;
	s->color[0]         = s->color[1] = s->color[2] = s->color[3] = 1.f;
	memcpy(s->modelview, identity, sizeof(identity));
	memcpy(s->projection, identity, sizeof(identity));
}

/// (Re)create our GL objects when the context is new.
static void PreparePrograms(void);

static int EnsureContext(void)
{
	EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context = emscripten_webgl_get_current_context();

	if (!context)
	{
		return 0;
	}
	if (context == wgl.context)
	{
		return 1;
	}

	if (!wgl.vertexArena)
	{
		wgl.vertexArena = malloc(WGL_VERTEX_ARENA);
		wgl.indexArena  = malloc(WGL_INDEX_ARENA);
		DefaultState(&wgl.cur);
		wgl.matrixMode = FF_MODELVIEW;
		wgl.scale      = wgl.nextScale = 1.f;
	}
	wgl.context = context;
	memset(wgl.programs, 0, sizeof(wgl.programs));
	wgl.numDraws   = wgl.numStates = 0;
	wgl.vertexUsed = wgl.indexUsed = 0;

	glGenVertexArrays(1, &wgl.vao);
	glBindVertexArray(wgl.vao);
	glGenBuffers(1, &wgl.vbo);
	glGenBuffers(1, &wgl.ibo);
	glBindBuffer(GL_ARRAY_BUFFER, wgl.vbo);
	glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, wgl.ibo);

	wgl.anisotropy = emscripten_webgl_enable_extension(context, "EXT_texture_filter_anisotropic");
	snprintf(wgl.extensions, sizeof(wgl.extensions),
	         "GL_ARB_multitexture GL_EXT_texture_env_add GL_EXT_compiled_vertex_array "
	         "GL_EXT_texture_edge_clamp GL_SGIS_texture_edge_clamp%s",
	         wgl.anisotropy ? " GL_EXT_texture_filter_anisotropic" : "");

	wgl.appliedValid   = 0;
	wgl.appliedProgram = 0;
	wgl.appliedUnit    = 0;
	wgl.appliedAttribs = 0;
	wgl.curDirty       = 1;
	glActiveTexture(GL_TEXTURE0);

	glGetIntegerv(GL_SAMPLES, &wgl.samples);
	{
		GLint maxSamples = 0;

		glGetIntegerv(GL_MAX_SAMPLES, &maxSamples);
		if (wgl.samples > maxSamples)
		{
			wgl.samples = maxSamples;
		}
	}
	wgl.gammaLut      = 0;
	wgl.gammaProgram  = 0;
	wgl.gammaUploaded = 0;
	wgl.sceneFbo      = wgl.sceneColorRb = wgl.sceneDepthRb = 0;
	wgl.resolveFbo    = wgl.resolveTex = 0;
	wgl.sceneWidth    = wgl.sceneHeight = 0;
	wgl.boundFbo      = 0;
	wgl.sceneDrawn    = 0;
	PreparePrograms();
	return 1;
}

/*
 * Render target and gamma
 */

static void DeleteSceneTargets(void)
{
	if (wgl.sceneFbo)
	{
		glDeleteFramebuffers(1, &wgl.sceneFbo);
		glDeleteRenderbuffers(1, &wgl.sceneDepthRb);
		if (wgl.sceneColorRb)
		{
			glDeleteRenderbuffers(1, &wgl.sceneColorRb);
		}
	}
	if (wgl.resolveFbo)
	{
		glDeleteFramebuffers(1, &wgl.resolveFbo);
		glDeleteTextures(1, &wgl.resolveTex);
	}
	wgl.sceneFbo   = wgl.sceneColorRb = wgl.sceneDepthRb = 0;
	wgl.resolveFbo = wgl.resolveTex = 0;
	wgl.sceneWidth = wgl.sceneHeight = 0;
}

/// Create (or resize) the offscreen scene target to match the canvas.
static int EnsureSceneTargets(void)
{
	int width = 0, height = 0;

	emscripten_webgl_get_drawing_buffer_size(wgl.context, &width, &height);
	if (width <= 0 || height <= 0)
	{
		return 0;
	}
	if (wgl.sceneFbo && width == wgl.sceneWidth && height == wgl.sceneHeight)
	{
		return 1;
	}
	DeleteSceneTargets();

	// the texture that gets sampled by the gamma pass
	glGenTextures(1, &wgl.resolveTex);
	glActiveTexture(GL_TEXTURE0);
	glBindTexture(GL_TEXTURE_2D, wgl.resolveTex);
	glTexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA8, width, height);
	// at full size every pixel is hit in its middle, so this only smooths a smaller picture
	glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
	glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
	glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
	glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
	wgl.appliedUnit       = 0;
	wgl.applied.texture[0] = wgl.resolveTex;

	glGenFramebuffers(1, &wgl.resolveFbo);
	glBindFramebuffer(GL_FRAMEBUFFER, wgl.resolveFbo);
	glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, wgl.resolveTex, 0);

	glGenRenderbuffers(1, &wgl.sceneDepthRb);
	glBindRenderbuffer(GL_RENDERBUFFER, wgl.sceneDepthRb);
	if (wgl.samples > 0)
	{
		// multisampled scene, resolved into resolveTex before the gamma pass
		glRenderbufferStorageMultisample(GL_RENDERBUFFER, wgl.samples, GL_DEPTH24_STENCIL8, width, height);
		glGenRenderbuffers(1, &wgl.sceneColorRb);
		glBindRenderbuffer(GL_RENDERBUFFER, wgl.sceneColorRb);
		glRenderbufferStorageMultisample(GL_RENDERBUFFER, wgl.samples, GL_RGBA8, width, height);
		glGenFramebuffers(1, &wgl.sceneFbo);
		glBindFramebuffer(GL_FRAMEBUFFER, wgl.sceneFbo);
		glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_RENDERBUFFER, wgl.sceneColorRb);
	}
	else
	{
		glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH24_STENCIL8, width, height);
		wgl.sceneFbo = wgl.resolveFbo;   // draw straight into the sampled texture
		glBindFramebuffer(GL_FRAMEBUFFER, wgl.sceneFbo);
	}
	glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_STENCIL_ATTACHMENT, GL_RENDERBUFFER, wgl.sceneDepthRb);
	wgl.boundFbo = wgl.sceneFbo;

	if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE)
	{
		printf("WebGL backend: scene framebuffer incomplete, gamma disabled\n");
		glBindFramebuffer(GL_FRAMEBUFFER, 0);
		wgl.boundFbo = 0;
		if (wgl.sceneFbo == wgl.resolveFbo)
		{
			wgl.sceneFbo = 0;
		}
		DeleteSceneTargets();
		wgl.gammaActive = 0;
		wgl.scale       = wgl.nextScale = 1.f;
		return 0;
	}
	wgl.sceneWidth  = width;
	wgl.sceneHeight = height;
	wgl.sceneDrawn  = 0;
	return 1;
}

/// Bind the framebuffer that draws should go to right now.
static void BindTarget(void)
{
	GLuint target = wgl.rendererFbo;

	if (target == 0 && OWN_TARGET() && EnsureSceneTargets())
	{
		target = wgl.sceneFbo;
	}
	if (target != wgl.boundFbo)
	{
		glBindFramebuffer(GL_FRAMEBUFFER, target);
		wgl.boundFbo = target;
	}
	if (target && target == wgl.sceneFbo)
	{
		wgl.sceneDrawn = 1;
	}
}

static const char *gammaVertexSource =
	"#version 300 es\n"
	"out vec2 v_uv;\n"
	"void main() {\n"
	"	vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);\n"
	"	v_uv = p;\n"
	"	gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);\n"
	"}\n";

static const char *gammaFragmentSource =
	"#version 300 es\n"
	"precision highp float;\n"
	"uniform sampler2D u_scene;\n"
	"uniform sampler2D u_lut;\n"
	"uniform vec4 u_part;\n"
	"in vec2 v_uv;\n"
	"out vec4 o_color;\n"
	"void main() {\n"
	"	ivec3 i = ivec3(clamp(texture(u_scene, min(v_uv * u_part.xy, u_part.zw)).rgb, 0.0, 1.0) * 255.0 + 0.5);\n"
	"	o_color = vec4(texelFetch(u_lut, ivec2(i.r, 0), 0).r,\n"
	"	               texelFetch(u_lut, ivec2(i.g, 0), 0).g,\n"
	"	               texelFetch(u_lut, ivec2(i.b, 0), 0).b, 1.0);\n"
	"}\n";

static GLuint CompileShader(GLenum type, const char *defines, const char *body);

static int EnsureGammaResources(void)
{
	if (!wgl.gammaProgram)
	{
		GLuint vs = CompileShader(GL_VERTEX_SHADER, NULL, gammaVertexSource);
		GLuint fs = CompileShader(GL_FRAGMENT_SHADER, NULL, gammaFragmentSource);
		GLint  ok = 0;

		wgl.gammaProgram = glCreateProgram();
		glAttachShader(wgl.gammaProgram, vs);
		glAttachShader(wgl.gammaProgram, fs);
		glLinkProgram(wgl.gammaProgram);
		glDeleteShader(vs);
		glDeleteShader(fs);
		glGetProgramiv(wgl.gammaProgram, GL_LINK_STATUS, &ok);
		if (!ok)
		{
			printf("WebGL backend: gamma program failed, gamma disabled\n");
			glDeleteProgram(wgl.gammaProgram);
			wgl.gammaProgram = 0;
			wgl.gammaActive  = 0;
			wgl.scale        = wgl.nextScale = 1.f;
			return 0;
		}
		wgl.gammaScale = glGetUniformLocation(wgl.gammaProgram, "u_part");
		glUseProgram(wgl.gammaProgram);
		glUniform1i(glGetUniformLocation(wgl.gammaProgram, "u_scene"), 0);
		glUniform1i(glGetUniformLocation(wgl.gammaProgram, "u_lut"), 1);
		wgl.appliedProgram = wgl.gammaProgram;
	}
	if (!wgl.gammaLut)
	{
		glGenTextures(1, &wgl.gammaLut);
		wgl.gammaUploaded = 0;
	}
	if (!wgl.gammaUploaded)
	{
		glActiveTexture(GL_TEXTURE1);
		glBindTexture(GL_TEXTURE_2D, wgl.gammaLut);
		glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, 256, 1, 0, GL_RGBA, GL_UNSIGNED_BYTE, wgl.gammaTable);
		glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
		glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
		wgl.appliedUnit        = 1;
		wgl.applied.texture[1] = wgl.gammaLut;
		wgl.gammaUploaded      = 1;
	}
	return 1;
}

static GLint Scaled(GLint v);

/**
 * @brief The game's gamma ramp (GLimp_SetGamma), applied when presenting.
 */
void wgl_SetGamma(const unsigned char *red, const unsigned char *green, const unsigned char *blue)
{
	int i, identityRamp = 1;

	for (i = 0; i < 256; i++)
	{
		wgl.gammaTable[i][0] = red[i];
		wgl.gammaTable[i][1] = green[i];
		wgl.gammaTable[i][2] = blue[i];
		wgl.gammaTable[i][3] = 255;
		if (red[i] != i || green[i] != i || blue[i] != i)
		{
			identityRamp = 0;
		}
	}
	wgl_Flush();
	wgl.gammaActive   = !identityRamp;
	wgl.gammaUploaded = 0;
}

/// A length in the renderer's pixels, in the pixels we draw now.
static GLint Scaled(GLint v)
{
	return wgl.scale < 1.f && wgl.rendererFbo == 0 ? (GLint)floorf(v * wgl.scale + 0.5f) : v;
}

/**
 * @brief Draw fewer pixels from the next frame on, and stretch the picture.
 *
 * Unlike a new video mode this costs nothing, so the page can do it whenever
 * the graphics card is too slow for the screen. The renderer doesn't notice.
 */
EMSCRIPTEN_KEEPALIVE void wgl_SetScale(float scale)
{
	wgl.nextScale = scale < 0.3f ? 0.3f : scale > 1.f ? 1.f : scale;
}

/**
 * @brief Show the finished frame: map the scene through the gamma table.
 */
static void PresentScene(void);

void wgl_Present(void)
{
	PresentScene();
	if (wgl.scale != wgl.nextScale)
	{
		wgl.scale        = wgl.nextScale;
		wgl.appliedValid = 0;
	}
}

static void PresentScene(void)
{
	wgl_Flush();
	if (!OWN_TARGET() || !wgl.sceneDrawn || !wgl.sceneFbo || !EnsureContext() || !EnsureGammaResources())
	{
		return;
	}

	if (wgl.samples > 0)
	{
		glBindFramebuffer(GL_READ_FRAMEBUFFER, wgl.sceneFbo);
		glBindFramebuffer(GL_DRAW_FRAMEBUFFER, wgl.resolveFbo);
		glDisable(GL_SCISSOR_TEST);
		glBlitFramebuffer(0, 0, wgl.sceneWidth, wgl.sceneHeight, 0, 0, wgl.sceneWidth, wgl.sceneHeight, GL_COLOR_BUFFER_BIT, GL_NEAREST);
	}
	{
		// nobody reads the depth any more: phones needn't write it to memory
		static const GLenum depth = GL_DEPTH_STENCIL_ATTACHMENT;

		glInvalidateFramebuffer(GL_FRAMEBUFFER, 1, &depth);
	}
	glBindFramebuffer(GL_FRAMEBUFFER, 0);
	wgl.boundFbo = 0;

	glDisable(GL_SCISSOR_TEST);
	glDisable(GL_BLEND);
	glDisable(GL_DEPTH_TEST);
	glDisable(GL_CULL_FACE);
	glDisable(GL_STENCIL_TEST);
	glDisable(GL_POLYGON_OFFSET_FILL);
	glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
	glViewport(0, 0, wgl.sceneWidth, wgl.sceneHeight);
	glUseProgram(wgl.gammaProgram);
	glUniform4f(wgl.gammaScale, (GLfloat)Scaled(wgl.sceneWidth) / wgl.sceneWidth, (GLfloat)Scaled(wgl.sceneHeight) / wgl.sceneHeight,
	            (Scaled(wgl.sceneWidth) - 0.5f) / wgl.sceneWidth, (Scaled(wgl.sceneHeight) - 0.5f) / wgl.sceneHeight);
	glActiveTexture(GL_TEXTURE0);
	glBindTexture(GL_TEXTURE_2D, wgl.resolveTex);
	glActiveTexture(GL_TEXTURE1);
	glBindTexture(GL_TEXTURE_2D, wgl.gammaLut);
	glBindVertexArray(wgl.vao);
	glDisableVertexAttribArray(ATTR_POS);
	glDisableVertexAttribArray(ATTR_COLOR);
	glDisableVertexAttribArray(ATTR_TC0);
	glDisableVertexAttribArray(ATTR_TC1);
	glDrawArrays(GL_TRIANGLES, 0, 3);

	// everything above bypassed the state cache
	wgl.appliedAttribs     = 0;
	wgl.appliedValid       = 0;
	wgl.appliedProgram     = wgl.gammaProgram;
	wgl.appliedUnit        = 1;
	wgl.applied.texture[0] = wgl.resolveTex;
	wgl.applied.texture[1] = wgl.gammaLut;
	wgl.sceneDrawn         = 0;
}

int wgl_HasExtension(const char *name)
{
	const char *p;
	size_t     len = strlen(name);

	EnsureContext();
	for (p = wgl.extensions; (p = strstr(p, name)) != NULL; p += len)
	{
		if ((p == wgl.extensions || p[-1] == ' ') && (p[len] == ' ' || p[len] == '\0'))
		{
			return 1;
		}
	}
	return 0;
}

/*
 * Shaders: one variant per combination of fixed-function features in use
 */

typedef enum { ENV_OFF = 0, ENV_MODULATE, ENV_REPLACE, ENV_DECAL, ENV_ADD } wglEnv_t;

static int EnvCode(GLboolean enabled, GLenum env)
{
	if (!enabled)
	{
		return ENV_OFF;
	}
	switch (env)
	{
	case FF_REPLACE: return ENV_REPLACE;
	case FF_DECAL:   return ENV_DECAL;
	case FF_ADD:     return ENV_ADD;
	default:         return ENV_MODULATE;
	}
}

static int ProgramKey(const wglState_t *s)
{
	int alpha = 0, fog = 0;

	if (s->alphaTest)
	{
		switch (s->alphaFunc)
		{
		case GL_GREATER: alpha = 1; break;
		case GL_LESS:    alpha = 2; break;
		case GL_GEQUAL:  alpha = 3; break;
		default:         alpha = 0; break;
		}
	}
	if (s->fog)
	{
		fog = s->fogMode == FF_LINEAR ? 1 : s->fogMode == FF_EXP2 ? 3 : 2;
	}
	return EnvCode(s->texEnabled[0], s->texEnv[0])
	       | (EnvCode(s->texEnabled[1], s->texEnv[1]) << 3)
	       | (alpha << 6)
	       | (fog << 8)
	       | ((s->clip ? 1 : 0) << 10);
}

static const char *vertexSource =
	"layout(location = 0) in vec4 a_pos;\n"
	"layout(location = 1) in vec4 a_color;\n"
	"layout(location = 2) in vec2 a_tc0;\n"
	"layout(location = 3) in vec2 a_tc1;\n"
	"uniform mat4 u_mvp;\n"
	"uniform vec4 u_eyeZ;\n"
	"uniform vec4 u_clip;\n"
	"out vec4 v_color;\n"
	"out vec2 v_tc0;\n"
	"out vec2 v_tc1;\n"
	"out float v_fogDist;\n"
	"out float v_clip;\n"
	"void main() {\n"
	"	vec4 p = vec4(a_pos.xyz, 1.0);\n"
	"	gl_Position = u_mvp * p;\n"
	"	gl_PointSize = 1.0;\n"
	"	v_color = a_color;\n"
	"	v_tc0 = a_tc0;\n"
	"	v_tc1 = a_tc1;\n"
	"#if FOG\n"
	"	v_fogDist = abs(dot(u_eyeZ, p));\n"
	"#endif\n"
	"#if CLIP\n"
	"	v_clip = dot(u_clip, p);\n"
	"#endif\n"
	"}\n";

static const char *fragmentSource =
	"precision highp float;\n"
	"in vec4 v_color;\n"
	"in vec2 v_tc0;\n"
	"in vec2 v_tc1;\n"
	"in float v_fogDist;\n"
	"in float v_clip;\n"
	"uniform sampler2D u_tex0;\n"
	"uniform sampler2D u_tex1;\n"
	"uniform float u_alphaRef;\n"
	"uniform vec4 u_fogColor;\n"
	"uniform vec3 u_fogParams;\n"
	"out vec4 o_color;\n"
	"vec4 env(vec4 c, vec4 t, int mode) {\n"
	"	if (mode == 1) return c * t;\n"
	"	if (mode == 2) return t;\n"
	"	if (mode == 3) return vec4(mix(c.rgb, t.rgb, t.a), c.a);\n"
	"	return vec4(c.rgb + t.rgb, c.a * t.a);\n"
	"}\n"
	"void main() {\n"
	"#if CLIP\n"
	"	if (v_clip < 0.0) discard;\n"
	"#endif\n"
	"	vec4 c = v_color;\n"
	"#if ENV0 > 0\n"
	"	c = env(c, texture(u_tex0, v_tc0), ENV0);\n"
	"#endif\n"
	"#if ENV1 > 0\n"
	"	c = env(c, texture(u_tex1, v_tc1), ENV1);\n"
	"#endif\n"
	"#if ALPHA == 1\n"
	"	if (!(c.a > u_alphaRef)) discard;\n"
	"#elif ALPHA == 2\n"
	"	if (!(c.a < u_alphaRef)) discard;\n"
	"#elif ALPHA == 3\n"
	"	if (!(c.a >= u_alphaRef)) discard;\n"
	"#endif\n"
	"#if FOG == 1\n"
	"	float f = clamp((u_fogParams.y - v_fogDist) / max(u_fogParams.y - u_fogParams.x, 0.0001), 0.0, 1.0);\n"
	"	c.rgb = mix(u_fogColor.rgb, c.rgb, f);\n"
	"#elif FOG == 2\n"
	"	c.rgb = mix(u_fogColor.rgb, c.rgb, clamp(exp(-u_fogParams.z * v_fogDist), 0.0, 1.0));\n"
	"#elif FOG == 3\n"
	"	float d = u_fogParams.z * v_fogDist;\n"
	"	c.rgb = mix(u_fogColor.rgb, c.rgb, clamp(exp(-d * d), 0.0, 1.0));\n"
	"#endif\n"
	"	o_color = c;\n"
	"}\n";

static GLuint CompileShader(GLenum type, const char *defines, const char *body)
{
	const char *sources[3] = { "#version 300 es\n", defines, body };
	GLuint     shader      = glCreateShader(type);

	if (defines)
	{
		glShaderSource(shader, 3, sources, NULL);
	}
	else
	{
		glShaderSource(shader, 1, &body, NULL);
	}
	glCompileShader(shader);
	return shader;
}

/// Start building a program. The browser can do this in the background until
/// something asks for the result (see GetProgram).
static void StartProgram(int key)
{
	wglProgram_t *p = &wgl.programs[key];
	char         defines[160];
	GLuint       vs, fs;

	snprintf(defines, sizeof(defines), "#define ENV0 %d\n#define ENV1 %d\n#define ALPHA %d\n#define FOG %d\n#define CLIP %d\n",
	         key & 7, (key >> 3) & 7, (key >> 6) & 3, (key >> 8) & 3, (key >> 10) & 1);
	vs         = CompileShader(GL_VERTEX_SHADER, defines, vertexSource);
	fs         = CompileShader(GL_FRAGMENT_SHADER, defines, fragmentSource);
	p->program = glCreateProgram();
	glAttachShader(p->program, vs);
	glAttachShader(p->program, fs);
	glLinkProgram(p->program);
	glDeleteShader(vs);
	glDeleteShader(fs);
}

static wglProgram_t *GetProgram(int key)
{
	wglProgram_t *p = &wgl.programs[key];
	GLint        ok = 0;

	if (p->ready)
	{
		return p;
	}
	if (!p->program)
	{
		StartProgram(key);
	}
	p->ready = 1;

	glGetProgramiv(p->program, GL_LINK_STATUS, &ok);
	if (!ok)
	{
		char log[1024];

		glGetProgramInfoLog(p->program, sizeof(log), NULL, log);
		printf("WebGL backend: program link failed: %s\n", log);
	}

	p->uMvp       = glGetUniformLocation(p->program, "u_mvp");
	p->uEyeZ      = glGetUniformLocation(p->program, "u_eyeZ");
	p->uClip      = glGetUniformLocation(p->program, "u_clip");
	p->uAlphaRef  = glGetUniformLocation(p->program, "u_alphaRef");
	p->uFogColor  = glGetUniformLocation(p->program, "u_fogColor");
	p->uFogParams = glGetUniformLocation(p->program, "u_fogParams");
	p->lastState  = -1;

	glUseProgram(p->program);
	glUniform1i(glGetUniformLocation(p->program, "u_tex0"), 0);
	glUniform1i(glGetUniformLocation(p->program, "u_tex1"), 1);
	wgl.appliedProgram = p->program;
	return p;
}

/// Build the programs a match uses while the game loads. Building one the
/// first time it is needed stalls that frame, for long on some systems.
static void PreparePrograms(void)
{
	int env1, alpha, fog;

	for (env1 = ENV_OFF; env1 <= ENV_MODULATE; env1++)
	{
		for (alpha = 0; alpha < 4; alpha++)
		{
			for (fog = 0; fog < 3; fog++)
			{
				StartProgram(ENV_MODULATE | (env1 << 3) | (alpha << 6) | (fog << 8));
			}
		}
	}
}

/*
 * Applying recorded state to WebGL (only what changed)
 */

static void SetCap(GLenum cap, unsigned bit, unsigned want, int force)
{
	if (force || ((wgl.applied.caps ^ want) & bit))
	{
		if (want & bit)
		{
			glEnable(cap);
		}
		else
		{
			glDisable(cap);
		}
	}
}

static void BindUnitTexture(int unit, GLuint texture)
{
	if (wgl.appliedUnit != (GLenum)unit)
	{
		glActiveTexture(GL_TEXTURE0 + unit);
		wgl.appliedUnit = unit;
	}
	glBindTexture(GL_TEXTURE_2D, texture);
	wgl.applied.texture[unit] = texture;
}

static void ApplyPipeline(const wglState_t *s, int withTextures)
{
	wglState_t *a    = &wgl.applied;
	int        force = !wgl.appliedValid;

	SetCap(GL_BLEND, CAP_BLEND, s->caps, force);
	SetCap(GL_DEPTH_TEST, CAP_DEPTH_TEST, s->caps, force);
	SetCap(GL_CULL_FACE, CAP_CULL_FACE, s->caps, force);
	SetCap(GL_POLYGON_OFFSET_FILL, CAP_POLY_OFFSET, s->caps, force);
	SetCap(GL_SCISSOR_TEST, CAP_SCISSOR, s->caps, force);
	SetCap(GL_STENCIL_TEST, CAP_STENCIL, s->caps, force);
	a->caps = s->caps;

	if (force || a->blendSrc != s->blendSrc || a->blendDst != s->blendDst)
	{
		glBlendFunc(s->blendSrc, s->blendDst);
		a->blendSrc = s->blendSrc;
		a->blendDst = s->blendDst;
	}
	if (force || a->depthFunc != s->depthFunc)
	{
		glDepthFunc(s->depthFunc);
		a->depthFunc = s->depthFunc;
	}
	if (force || a->depthMask != s->depthMask)
	{
		glDepthMask(s->depthMask);
		a->depthMask = s->depthMask;
	}
	if (force || a->cullFace != s->cullFace)
	{
		glCullFace(s->cullFace);
		a->cullFace = s->cullFace;
	}
	if (force || a->polyFactor != s->polyFactor || a->polyUnits != s->polyUnits)
	{
		glPolygonOffset(s->polyFactor, s->polyUnits);
		a->polyFactor = s->polyFactor;
		a->polyUnits  = s->polyUnits;
	}
	if (force || a->depthNear != s->depthNear || a->depthFar != s->depthFar)
	{
		glDepthRangef(s->depthNear, s->depthFar);
		a->depthNear = s->depthNear;
		a->depthFar  = s->depthFar;
	}
	if (force || memcmp(a->colorMask, s->colorMask, sizeof(s->colorMask)))
	{
		glColorMask(s->colorMask[0], s->colorMask[1], s->colorMask[2], s->colorMask[3]);
		memcpy(a->colorMask, s->colorMask, sizeof(s->colorMask));
	}
	if (force || memcmp(a->viewport, s->viewport, sizeof(s->viewport)))
	{
		GLint x = Scaled(s->viewport[0]), y = Scaled(s->viewport[1]);

		glViewport(x, y, Scaled(s->viewport[0] + s->viewport[2]) - x, Scaled(s->viewport[1] + s->viewport[3]) - y);
		memcpy(a->viewport, s->viewport, sizeof(s->viewport));
	}
	if (force || memcmp(a->scissor, s->scissor, sizeof(s->scissor)))
	{
		GLint x = Scaled(s->scissor[0]), y = Scaled(s->scissor[1]);

		glScissor(x, y, Scaled(s->scissor[0] + s->scissor[2]) - x, Scaled(s->scissor[1] + s->scissor[3]) - y);
		memcpy(a->scissor, s->scissor, sizeof(s->scissor));
	}
	if (force || a->stencilFunc != s->stencilFunc || a->stencilRef != s->stencilRef || a->stencilValueMask != s->stencilValueMask)
	{
		glStencilFunc(s->stencilFunc, s->stencilRef, s->stencilValueMask);
		a->stencilFunc      = s->stencilFunc;
		a->stencilRef       = s->stencilRef;
		a->stencilValueMask = s->stencilValueMask;
	}
	if (force || a->stencilFail != s->stencilFail || a->stencilZFail != s->stencilZFail || a->stencilZPass != s->stencilZPass)
	{
		glStencilOp(s->stencilFail, s->stencilZFail, s->stencilZPass);
		a->stencilFail  = s->stencilFail;
		a->stencilZFail = s->stencilZFail;
		a->stencilZPass = s->stencilZPass;
	}
	if (force || a->stencilWriteMask != s->stencilWriteMask)
	{
		glStencilMask(s->stencilWriteMask);
		a->stencilWriteMask = s->stencilWriteMask;
	}
	if (withTextures)
	{
		int unit;

		for (unit = 0; unit < 2; unit++)
		{
			if (s->texEnabled[unit] && (force || a->texture[unit] != s->texture[unit]))
			{
				BindUnitTexture(unit, s->texture[unit]);
			}
		}
	}
	wgl.appliedValid = 1;
}

static void SetAttrib(GLuint index, int enabled)
{
	unsigned bit = 1u << index;

	if (enabled && !(wgl.appliedAttribs & bit))
	{
		glEnableVertexAttribArray(index);
		wgl.appliedAttribs |= bit;
	}
	else if (!enabled && (wgl.appliedAttribs & bit))
	{
		glDisableVertexAttribArray(index);
		wgl.appliedAttribs &= ~bit;
	}
}

static void SetUniforms(wglProgram_t *p, const wglState_t *s, int stateIndex)
{
	GLfloat mvp[16];

	if (p->lastState == stateIndex)
	{
		return;
	}
	p->lastState = stateIndex;

	MatMul(s->projection, s->modelview, mvp);
	glUniformMatrix4fv(p->uMvp, 1, GL_FALSE, mvp);
	if (p->uEyeZ >= 0)
	{
		const GLfloat *m = s->modelview;

		glUniform4f(p->uEyeZ, m[2], m[6], m[10], m[14]);
		glUniform4f(p->uFogColor, s->fogColor[0], s->fogColor[1], s->fogColor[2], s->fogColor[3]);
		glUniform3f(p->uFogParams, s->fogStart, s->fogEnd, s->fogDensity);
	}
	if (p->uClip >= 0)
	{
		// eye-space plane to object space: plane * modelview
		const GLfloat *m = s->modelview;
		const GLfloat *e = s->clipPlane;
		GLfloat       o[4];
		int           j;

		for (j = 0; j < 4; j++)
		{
			o[j] = e[0] * m[j * 4] + e[1] * m[j * 4 + 1] + e[2] * m[j * 4 + 2] + e[3] * m[j * 4 + 3];
		}
		glUniform4fv(p->uClip, 1, o);
	}
	if (p->uAlphaRef >= 0)
	{
		glUniform1f(p->uAlphaRef, s->alphaRef);
	}
}

/*
 * Flushing the batch
 */

void wgl_Flush(void)
{
	int i, lastState = -1;

	if (!wgl.numDraws || !EnsureContext())
	{
		wgl.numDraws   = wgl.numStates = 0;
		wgl.vertexUsed = wgl.indexUsed = 0;
		return;
	}

	BindTarget();
	glBindVertexArray(wgl.vao);
	glBindBuffer(GL_ARRAY_BUFFER, wgl.vbo);
	glBufferData(GL_ARRAY_BUFFER, wgl.vertexUsed, wgl.vertexArena, GL_STREAM_DRAW);
	if (wgl.indexUsed)
	{
		glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, wgl.ibo);
		glBufferData(GL_ELEMENT_ARRAY_BUFFER, wgl.indexUsed, wgl.indexArena, GL_STREAM_DRAW);
	}

	for (i = 0; i < wgl.numDraws; i++)
	{
		const wglDraw_t  *d = &wgl.draws[i];
		const wglState_t *s = &wgl.states[d->state];
		wglProgram_t     *p;

		if (d->state != lastState)
		{
			ApplyPipeline(s, 1);
			lastState = d->state;
		}

		p = GetProgram(ProgramKey(s));
		if (wgl.appliedProgram != p->program)
		{
			glUseProgram(p->program);
			wgl.appliedProgram = p->program;
		}
		SetUniforms(p, s, d->state);

		SetAttrib(ATTR_POS, 1);
		glVertexAttribPointer(ATTR_POS, d->posSize, GL_FLOAT, GL_FALSE, d->posSize * 4, (const void *)(intptr_t)d->posOffset);
		if (d->colorOffset >= 0)
		{
			SetAttrib(ATTR_COLOR, 1);
			glVertexAttribPointer(ATTR_COLOR, 4, GL_UNSIGNED_BYTE, GL_TRUE, 4, (const void *)(intptr_t)d->colorOffset);
		}
		else
		{
			SetAttrib(ATTR_COLOR, 0);
			glVertexAttrib4f(ATTR_COLOR, s->color[0], s->color[1], s->color[2], s->color[3]);
		}
		if (d->tc0Offset >= 0)
		{
			SetAttrib(ATTR_TC0, 1);
			glVertexAttribPointer(ATTR_TC0, 2, GL_FLOAT, GL_FALSE, 8, (const void *)(intptr_t)d->tc0Offset);
		}
		else
		{
			SetAttrib(ATTR_TC0, 0);
			glVertexAttrib4f(ATTR_TC0, s->texCoord[0], s->texCoord[1], 0.f, 1.f);
		}
		if (d->tc1Offset >= 0)
		{
			SetAttrib(ATTR_TC1, 1);
			glVertexAttribPointer(ATTR_TC1, 2, GL_FLOAT, GL_FALSE, 8, (const void *)(intptr_t)d->tc1Offset);
		}
		else
		{
			SetAttrib(ATTR_TC1, 0);
		}

		if (d->indexOffset >= 0)
		{
			glDrawElements(d->mode, d->count, GL_UNSIGNED_SHORT, (const void *)(intptr_t)d->indexOffset);
		}
		else
		{
			glDrawArrays(d->mode, d->first, d->count);
		}
	}

	wgl.numDraws         = wgl.numStates = 0;
	wgl.vertexUsed       = wgl.indexUsed = 0;
	wgl.lockedPosPointer = NULL;
	wgl.lockedIndexPointer = NULL;
	wgl.curDirty         = 1;
}

/*
 * Recording draws
 */

static int Reserve(int vertexBytes, int indexBytes)
{
	if (wgl.numDraws >= WGL_MAX_DRAWS || wgl.numStates >= WGL_MAX_DRAWS
	    || wgl.vertexUsed + vertexBytes > WGL_VERTEX_ARENA || wgl.indexUsed + indexBytes > WGL_INDEX_ARENA)
	{
		wgl_Flush();
	}
	return vertexBytes <= WGL_VERTEX_ARENA && indexBytes <= WGL_INDEX_ARENA;
}

static int AllocVertex(int bytes)
{
	int offset = wgl.vertexUsed;

	wgl.vertexUsed += (bytes + 3) & ~3;
	return offset;
}

static int CurrentStateIndex(void)
{
	if (wgl.curDirty || !wgl.numStates)
	{
		wgl.states[wgl.numStates++] = wgl.cur;
		wgl.curDirty = 0;
	}
	return wgl.numStates - 1;
}

/// Copy `count` elements of `elemBytes` from a strided client array into the arena.
static int CopyArray(const wglArray_t *a, int elemBytes, int first, int count)
{
	int                 offset = AllocVertex(elemBytes * count);
	int                 stride = a->stride ? a->stride : elemBytes;
	const unsigned char *src   = (const unsigned char *)a->pointer + (size_t)stride * first;
	unsigned char       *dst   = wgl.vertexArena + offset;

	if (stride == elemBytes)
	{
		memcpy(dst, src, (size_t)elemBytes * count);
	}
	else
	{
		int i;

		for (i = 0; i < count; i++)
		{
			memcpy(dst + i * elemBytes, src + (size_t)i * stride, elemBytes);
		}
	}
	return offset;
}

static void RecordArrays(GLenum mode, GLsizei count, const GLushort *indices, int first, int numVerts)
{
	wglDraw_t *d;
	int       posBytes, need, unit;

	if (!wgl.vertexArray.enabled || !wgl.vertexArray.pointer || wgl.vertexArray.type != GL_FLOAT || count <= 0 || numVerts <= 0)
	{
		return;
	}

	posBytes = wgl.vertexArray.size * 4;
	need     = (posBytes + 4 + 16 + 12) * numVerts + 64;
	if (!Reserve(need, indices ? count * 2 + 4 : 0))
	{
		return;
	}

	d = &wgl.draws[wgl.numDraws];
	memset(d, 0, sizeof(*d));
	d->mode    = mode;
	d->count   = count;
	d->posSize = wgl.vertexArray.size;
	d->first   = 0;

	// positions don't change while the arrays are locked: upload them once
	if (wgl.locked && wgl.lockedPosPointer == wgl.vertexArray.pointer && wgl.lockedPosSize == d->posSize)
	{
		d->posOffset = wgl.lockedPosOffset;
	}
	else
	{
		d->posOffset = CopyArray(&wgl.vertexArray, posBytes, first, numVerts);
		if (wgl.locked)
		{
			wgl.lockedPosPointer = wgl.vertexArray.pointer;
			wgl.lockedPosOffset  = d->posOffset;
			wgl.lockedPosSize    = d->posSize;
		}
	}

	d->colorOffset = -1;
	if (wgl.colorArray.enabled && wgl.colorArray.pointer && wgl.colorArray.type == GL_UNSIGNED_BYTE && wgl.colorArray.size == 4)
	{
		d->colorOffset = CopyArray(&wgl.colorArray, 4, first, numVerts);
	}

	d->tc0Offset = d->tc1Offset = -1;
	for (unit = 0; unit < 2; unit++)
	{
		const wglArray_t *tc = &wgl.texCoordArray[unit];

		if (wgl.cur.texEnabled[unit] && tc->enabled && tc->pointer && tc->type == GL_FLOAT && tc->size >= 2)
		{
			wglArray_t two = *tc;
			int        off;

			if (!two.stride)
			{
				two.stride = tc->size * 4;
			}
			off = CopyArray(&two, 8, first, numVerts);
			if (unit == 0)
			{
				d->tc0Offset = off;
			}
			else
			{
				d->tc1Offset = off;
			}
		}
	}

	if (indices)
	{
		if (wgl.locked && wgl.lockedIndexPointer == indices && wgl.lockedIndexCount == count)
		{
			d->indexOffset = wgl.lockedIndexOffset;
		}
		else
		{
			d->indexOffset = wgl.indexUsed;
			memcpy(wgl.indexArena + wgl.indexUsed, indices, (size_t)count * 2);
			wgl.indexUsed += (count * 2 + 3) & ~3;
			if (wgl.locked)
			{
				wgl.lockedIndexPointer = indices;
				wgl.lockedIndexCount   = count;
				wgl.lockedIndexOffset  = d->indexOffset;
			}
		}
	}
	else
	{
		d->indexOffset = -1;
	}

	d->state = CurrentStateIndex();
	wgl.numDraws++;
}

void wgl_DrawElements(GLenum mode, GLsizei count, GLenum type, const void *indices)
{
	const GLushort *idx = (const GLushort *)indices;
	int            numVerts, i;

	if (type != GL_UNSIGNED_SHORT || !indices || count <= 0)
	{
		return;
	}

	if (wgl.locked && wgl.lockCount > 0)
	{
		numVerts = wgl.lockFirst + wgl.lockCount;
	}
	else
	{
		int maxIndex = 0;

		for (i = 0; i < count; i++)
		{
			if (idx[i] > maxIndex)
			{
				maxIndex = idx[i];
			}
		}
		numVerts = maxIndex + 1;
	}
	RecordArrays(mode, count, idx, 0, numVerts);
}

void wgl_DrawArrays(GLenum mode, GLint first, GLsizei count)
{
	if (first < 0 || count <= 0)
	{
		return;
	}
	// arrays are copied from `first`, so the draw starts at 0
	RecordArrays(mode, count, NULL, first, count);
}

/*
 * Client arrays
 */

void wgl_VertexPointer(GLint size, GLenum type, GLsizei stride, const void *ptr)
{
	wgl.vertexArray.size    = size;
	wgl.vertexArray.type    = type;
	wgl.vertexArray.stride  = stride;
	wgl.vertexArray.pointer = ptr;
}

void wgl_ColorPointer(GLint size, GLenum type, GLsizei stride, const void *ptr)
{
	wgl.colorArray.size    = size;
	wgl.colorArray.type    = type;
	wgl.colorArray.stride  = stride;
	wgl.colorArray.pointer = ptr;
}

void wgl_TexCoordPointer(GLint size, GLenum type, GLsizei stride, const void *ptr)
{
	wglArray_t *a = &wgl.texCoordArray[wgl.clientUnit];

	a->size    = size;
	a->type    = type;
	a->stride  = stride;
	a->pointer = ptr;
}

static wglArray_t *ClientArray(GLenum array)
{
	switch (array)
	{
	case FF_VERTEX_ARRAY:        return &wgl.vertexArray;
	case FF_COLOR_ARRAY:         return &wgl.colorArray;
	case FF_TEXTURE_COORD_ARRAY: return &wgl.texCoordArray[wgl.clientUnit];
	default:                     return NULL;
	}
}

void wgl_EnableClientState(GLenum array)
{
	wglArray_t *a = ClientArray(array);

	if (a)
	{
		a->enabled = GL_TRUE;
	}
}

void wgl_DisableClientState(GLenum array)
{
	wglArray_t *a = ClientArray(array);

	if (a)
	{
		a->enabled = GL_FALSE;
	}
}

void wgl_ClientActiveTexture(GLenum unit)
{
	wgl.clientUnit = (unit == GL_TEXTURE1) ? 1 : 0;
}

void wgl_ActiveTexture(GLenum unit)
{
	wgl.activeUnit = (unit == GL_TEXTURE1) ? 1 : 0;
}

void wgl_LockArrays(GLint first, GLsizei count)
{
	wgl.locked             = 1;
	wgl.lockFirst          = first;
	wgl.lockCount          = count;
	wgl.lockedPosPointer   = NULL;
	wgl.lockedIndexPointer = NULL;
}

void wgl_UnlockArrays(void)
{
	wgl.locked             = 0;
	wgl.lockedPosPointer   = NULL;
	wgl.lockedIndexPointer = NULL;
}

/*
 * Immediate mode (sky, debug drawing, a few 2D paths)
 */

void wgl_Begin(GLenum mode)
{
	wgl.immMode  = mode;
	wgl.immCount = 0;
}

static void ImmVertex(GLfloat x, GLfloat y, GLfloat z)
{
	int i = wgl.immCount;

	if (i >= WGL_IMMEDIATE_MAX)
	{
		return;
	}
	wgl.immPos[i][0]   = x;
	wgl.immPos[i][1]   = y;
	wgl.immPos[i][2]   = z;
	wgl.immColor[i][0] = (GLubyte)(fminf(fmaxf(wgl.cur.color[0], 0.f), 1.f) * 255.f + 0.5f);
	wgl.immColor[i][1] = (GLubyte)(fminf(fmaxf(wgl.cur.color[1], 0.f), 1.f) * 255.f + 0.5f);
	wgl.immColor[i][2] = (GLubyte)(fminf(fmaxf(wgl.cur.color[2], 0.f), 1.f) * 255.f + 0.5f);
	wgl.immColor[i][3] = (GLubyte)(fminf(fmaxf(wgl.cur.color[3], 0.f), 1.f) * 255.f + 0.5f);
	wgl.immTc[i][0]    = wgl.cur.texCoord[0];
	wgl.immTc[i][1]    = wgl.cur.texCoord[1];
	wgl.immCount++;
}

void wgl_End(void)
{
	wglArray_t saveVertex = wgl.vertexArray, saveColor = wgl.colorArray, saveTc0 = wgl.texCoordArray[0], saveTc1 = wgl.texCoordArray[1];
	GLenum     mode       = wgl.immMode;
	int        n          = wgl.immCount;

	wgl.immCount = 0;
	if (n <= 0)
	{
		return;
	}

	wgl.vertexArray                 = (wglArray_t){ 3, GL_FLOAT, 0, wgl.immPos, GL_TRUE };
	wgl.colorArray                  = (wglArray_t){ 4, GL_UNSIGNED_BYTE, 0, wgl.immColor, GL_TRUE };
	wgl.texCoordArray[0]            = (wglArray_t){ 2, GL_FLOAT, 0, wgl.immTc, GL_TRUE };
	wgl.texCoordArray[1].enabled    = GL_FALSE;

	if (mode == FF_QUADS)
	{
		static GLushort quadIndexes[WGL_IMMEDIATE_MAX / 4 * 6];
		int             q, quads = n / 4;

		for (q = 0; q < quads; q++)
		{
			quadIndexes[q * 6 + 0] = q * 4 + 0;
			quadIndexes[q * 6 + 1] = q * 4 + 1;
			quadIndexes[q * 6 + 2] = q * 4 + 2;
			quadIndexes[q * 6 + 3] = q * 4 + 0;
			quadIndexes[q * 6 + 4] = q * 4 + 2;
			quadIndexes[q * 6 + 5] = q * 4 + 3;
		}
		if (quads)
		{
			int saveLocked = wgl.locked;

			wgl.locked = 0;
			RecordArrays(GL_TRIANGLES, quads * 6, quadIndexes, 0, quads * 4);
			wgl.locked = saveLocked;
		}
	}
	else
	{
		int saveLocked = wgl.locked;

		wgl.locked = 0;
		RecordArrays(mode == FF_POLYGON ? GL_TRIANGLE_FAN : mode, n, NULL, 0, n);
		wgl.locked = saveLocked;
	}

	wgl.vertexArray      = saveVertex;
	wgl.colorArray       = saveColor;
	wgl.texCoordArray[0] = saveTc0;
	wgl.texCoordArray[1] = saveTc1;
}

void wgl_Vertex2f(GLfloat x, GLfloat y)
{
	ImmVertex(x, y, 0.f);
}

void wgl_Vertex3f(GLfloat x, GLfloat y, GLfloat z)
{
	ImmVertex(x, y, z);
}

void wgl_Vertex3fv(const GLfloat *v)
{
	ImmVertex(v[0], v[1], v[2]);
}

void wgl_TexCoord2f(GLfloat s, GLfloat t)
{
	wgl.cur.texCoord[0] = s;
	wgl.cur.texCoord[1] = t;
	DIRTY();
}

void wgl_TexCoord2fv(const GLfloat *v)
{
	wgl_TexCoord2f(v[0], v[1]);
}

void wgl_Color4f(GLfloat r, GLfloat g, GLfloat b, GLfloat a)
{
	if (wgl.cur.color[0] != r || wgl.cur.color[1] != g || wgl.cur.color[2] != b || wgl.cur.color[3] != a)
	{
		wgl.cur.color[0] = r;
		wgl.cur.color[1] = g;
		wgl.cur.color[2] = b;
		wgl.cur.color[3] = a;
		DIRTY();
	}
}

void wgl_Color3f(GLfloat r, GLfloat g, GLfloat b)
{
	wgl_Color4f(r, g, b, 1.f);
}

void wgl_Color3fv(const GLfloat *v)
{
	wgl_Color4f(v[0], v[1], v[2], 1.f);
}

void wgl_Color4fv(const GLfloat *v)
{
	wgl_Color4f(v[0], v[1], v[2], v[3]);
}

void wgl_Color4ubv(const GLubyte *v)
{
	wgl_Color4f(v[0] / 255.f, v[1] / 255.f, v[2] / 255.f, v[3] / 255.f);
}

/*
 * Matrices
 */

void wgl_MatrixMode(GLenum mode)
{
	wgl.matrixMode = mode;
}

void wgl_LoadMatrixf(const GLfloat *m)
{
	if (wgl.matrixMode == FF_TEXTURE)
	{
		return;
	}
	memcpy(CurrentMatrix(), m, sizeof(GLfloat) * 16);
	DIRTY();
}

void wgl_LoadIdentity(void)
{
	wgl_LoadMatrixf(identity);
}

void wgl_PushMatrix(void)
{
	int which = wgl.matrixMode == FF_PROJECTION;

	if (wgl.matrixMode == FF_TEXTURE || wgl.stackDepth[which] >= WGL_STACK_DEPTH)
	{
		return;
	}
	memcpy(wgl.stack[which][wgl.stackDepth[which]++], CurrentMatrix(), sizeof(GLfloat) * 16);
}

void wgl_PopMatrix(void)
{
	int which = wgl.matrixMode == FF_PROJECTION;

	if (wgl.matrixMode == FF_TEXTURE || wgl.stackDepth[which] <= 0)
	{
		return;
	}
	memcpy(CurrentMatrix(), wgl.stack[which][--wgl.stackDepth[which]], sizeof(GLfloat) * 16);
	DIRTY();
}

void wgl_Ortho(double l, double r, double b, double t, double n, double f)
{
	GLfloat m[16] = { 0 };

	if (wgl.matrixMode == FF_TEXTURE || r == l || t == b || f == n)
	{
		return;
	}
	m[0]  = (GLfloat)(2.0 / (r - l));
	m[5]  = (GLfloat)(2.0 / (t - b));
	m[10] = (GLfloat)(-2.0 / (f - n));
	m[12] = (GLfloat)(-(r + l) / (r - l));
	m[13] = (GLfloat)(-(t + b) / (t - b));
	m[14] = (GLfloat)(-(f + n) / (f - n));
	m[15] = 1.f;
	MatMul(CurrentMatrix(), m, CurrentMatrix());
	DIRTY();
}

void wgl_Translatef(GLfloat x, GLfloat y, GLfloat z)
{
	GLfloat m[16];

	if (wgl.matrixMode == FF_TEXTURE)
	{
		return;
	}
	memcpy(m, identity, sizeof(m));
	m[12] = x;
	m[13] = y;
	m[14] = z;
	MatMul(CurrentMatrix(), m, CurrentMatrix());
	DIRTY();
}

/*
 * Fixed-function state
 */

void wgl_TexEnvf(GLenum target, GLenum pname, GLfloat param)
{
	(void)target;
	if (pname == FF_TEXTURE_ENV_MODE && wgl.cur.texEnv[wgl.activeUnit] != (GLenum)param)
	{
		wgl.cur.texEnv[wgl.activeUnit] = (GLenum)param;
		DIRTY();
	}
}

void wgl_TexEnvi(GLenum target, GLenum pname, GLint param)
{
	wgl_TexEnvf(target, pname, (GLfloat)param);
}

void wgl_AlphaFunc(GLenum func, GLfloat ref)
{
	wgl.cur.alphaFunc = func;
	wgl.cur.alphaRef  = ref;
	DIRTY();
}

void wgl_Fogf(GLenum pname, GLfloat param)
{
	switch (pname)
	{
	case FF_FOG_START:   wgl.cur.fogStart = param; break;
	case FF_FOG_END:     wgl.cur.fogEnd = param; break;
	case FF_FOG_DENSITY: wgl.cur.fogDensity = param; break;
	case FF_FOG_MODE:    wgl.cur.fogMode = (GLenum)param; break;
	default:             return;
	}
	DIRTY();
}

void wgl_Fogi(GLenum pname, GLint param)
{
	wgl_Fogf(pname, (GLfloat)param);
}

void wgl_Fogfv(GLenum pname, const GLfloat *params)
{
	if (pname == FF_FOG_COLOR)
	{
		memcpy(wgl.cur.fogColor, params, sizeof(wgl.cur.fogColor));
		DIRTY();
	}
	else
	{
		wgl_Fogf(pname, params[0]);
	}
}

void wgl_ClipPlane(GLenum plane, const double *eq)
{
	GLfloat inv[16];
	int     j;

	if (plane != FF_CLIP_PLANE0 || !MatInvert(wgl.cur.modelview, inv))
	{
		return;
	}
	// OpenGL stores the plane in eye space: equation * inverse(modelview)
	for (j = 0; j < 4; j++)
	{
		wgl.cur.clipPlane[j] = (GLfloat)(eq[0] * inv[j * 4] + eq[1] * inv[j * 4 + 1] + eq[2] * inv[j * 4 + 2] + eq[3] * inv[j * 4 + 3]);
	}
	DIRTY();
}

static void SetCapState(GLenum cap, GLboolean on)
{
	unsigned bit = 0;

	switch (cap)
	{
	case GL_BLEND:               bit = CAP_BLEND; break;
	case GL_DEPTH_TEST:          bit = CAP_DEPTH_TEST; break;
	case GL_CULL_FACE:           bit = CAP_CULL_FACE; break;
	case GL_POLYGON_OFFSET_FILL: bit = CAP_POLY_OFFSET; break;
	case GL_SCISSOR_TEST:        bit = CAP_SCISSOR; break;
	case GL_STENCIL_TEST:        bit = CAP_STENCIL; break;
	case GL_TEXTURE_2D:
		wgl.cur.texEnabled[wgl.activeUnit] = on;
		DIRTY();
		return;
	case FF_ALPHA_TEST:
		wgl.cur.alphaTest = on;
		DIRTY();
		return;
	case FF_FOG:
		wgl.cur.fog = on;
		DIRTY();
		return;
	case FF_CLIP_PLANE0:
		wgl.cur.clip = on;
		DIRTY();
		return;
	default:
		return; // other fixed-function caps have no WebGL equivalent
	}
	if (on)
	{
		wgl.cur.caps |= bit;
	}
	else
	{
		wgl.cur.caps &= ~bit;
	}
	DIRTY();
}

void wgl_Enable(GLenum cap)
{
	SetCapState(cap, GL_TRUE);
}

void wgl_Disable(GLenum cap)
{
	SetCapState(cap, GL_FALSE);
}

void wgl_BlendFunc(GLenum src, GLenum dst)
{
	wgl.cur.blendSrc = src;
	wgl.cur.blendDst = dst;
	DIRTY();
}

void wgl_DepthFunc(GLenum func)
{
	wgl.cur.depthFunc = func;
	DIRTY();
}

void wgl_DepthMask(GLboolean flag)
{
	wgl.cur.depthMask = flag;
	DIRTY();
}

void wgl_DepthRange(double zNear, double zFar)
{
	wgl.cur.depthNear = (GLfloat)zNear;
	wgl.cur.depthFar  = (GLfloat)zFar;
	DIRTY();
}

void wgl_CullFace(GLenum mode)
{
	wgl.cur.cullFace = mode;
	DIRTY();
}

void wgl_PolygonOffset(GLfloat factor, GLfloat units)
{
	wgl.cur.polyFactor = factor;
	wgl.cur.polyUnits  = units;
	DIRTY();
}

void wgl_ColorMask(GLboolean r, GLboolean g, GLboolean b, GLboolean a)
{
	wgl.cur.colorMask[0] = r;
	wgl.cur.colorMask[1] = g;
	wgl.cur.colorMask[2] = b;
	wgl.cur.colorMask[3] = a;
	DIRTY();
}

void wgl_Scissor(GLint x, GLint y, GLsizei w, GLsizei h)
{
	wgl.cur.scissor[0] = x;
	wgl.cur.scissor[1] = y;
	wgl.cur.scissor[2] = w;
	wgl.cur.scissor[3] = h;
	DIRTY();
}

void wgl_Viewport(GLint x, GLint y, GLsizei w, GLsizei h)
{
	wgl.cur.viewport[0] = x;
	wgl.cur.viewport[1] = y;
	wgl.cur.viewport[2] = w;
	wgl.cur.viewport[3] = h;
	DIRTY();
}

void wgl_StencilFunc(GLenum func, GLint ref, GLuint mask)
{
	wgl.cur.stencilFunc      = func;
	wgl.cur.stencilRef       = ref;
	wgl.cur.stencilValueMask = mask;
	DIRTY();
}

void wgl_StencilOp(GLenum sfail, GLenum dpfail, GLenum dppass)
{
	wgl.cur.stencilFail  = sfail;
	wgl.cur.stencilZFail = dpfail;
	wgl.cur.stencilZPass = dppass;
	DIRTY();
}

void wgl_StencilMask(GLuint mask)
{
	wgl.cur.stencilWriteMask = mask;
	DIRTY();
}

void wgl_BindTexture(GLenum target, GLuint texture)
{
	if (target == GL_TEXTURE_2D && wgl.cur.texture[wgl.activeUnit] != texture)
	{
		wgl.cur.texture[wgl.activeUnit] = texture;
		DIRTY();
	}
}

/*
 * Commands that act on GPU objects right away
 */

/// Flush, then make the renderer's current texture binding real.
static int PrepareTextureCommand(GLenum target)
{
	wgl_Flush();
	if (!EnsureContext() || target != GL_TEXTURE_2D)
	{
		return 0;
	}
	BindTarget();   // copies read from the renderer's framebuffer
	BindUnitTexture(wgl.activeUnit, wgl.cur.texture[wgl.activeUnit]);
	return 1;
}

static GLenum UploadInternalFormat(GLenum format, GLenum type)
{
	if (type != GL_UNSIGNED_BYTE)
	{
		return format == FF_DEPTH_COMPONENT ? GL_DEPTH_COMPONENT24 : format;
	}
	switch (format)
	{
	case GL_RGBA:            return GL_RGBA8;
	case GL_RGB:             return GL_RGB8;
	case FF_LUMINANCE:       return FF_LUMINANCE;
	case FF_LUMINANCE_ALPHA: return FF_LUMINANCE_ALPHA;
	case FF_ALPHA:           return FF_ALPHA;
	default:                 return format;
	}
}

void wgl_TexImage2D(GLenum target, GLint level, GLint internalformat, GLsizei width, GLsizei height, GLint border, GLenum format, GLenum type, const void *pixels)
{
	(void)internalformat;
	if (PrepareTextureCommand(target))
	{
		glTexImage2D(target, level, UploadInternalFormat(format, type), width, height, border, format, type, pixels);
	}
}

void wgl_TexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLsizei width, GLsizei height, GLenum format, GLenum type, const void *pixels)
{
	if (PrepareTextureCommand(target))
	{
		glTexSubImage2D(target, level, xoffset, yoffset, width, height, format, type, pixels);
	}
}

static int TexParamSupported(GLenum pname)
{
	return pname == GL_TEXTURE_MIN_FILTER || pname == GL_TEXTURE_MAG_FILTER || pname == GL_TEXTURE_WRAP_S
	       || pname == GL_TEXTURE_WRAP_T || pname == GL_TEXTURE_MAX_LEVEL || pname == GL_TEXTURE_BASE_LEVEL
	       || (pname == FF_MAX_ANISOTROPY && wgl.anisotropy);
}

void wgl_TexParameterf(GLenum target, GLenum pname, GLfloat param)
{
	if (!TexParamSupported(pname) || !PrepareTextureCommand(target))
	{
		return;
	}
	if ((pname == GL_TEXTURE_WRAP_S || pname == GL_TEXTURE_WRAP_T) && (GLenum)param == FF_CLAMP)
	{
		param = (GLfloat)GL_CLAMP_TO_EDGE;
	}
	glTexParameterf(target, pname, param);
}

void wgl_TexParameteri(GLenum target, GLenum pname, GLint param)
{
	wgl_TexParameterf(target, pname, (GLfloat)param);
}

void wgl_TexParameterfv(GLenum target, GLenum pname, const GLfloat *params)
{
	wgl_TexParameterf(target, pname, params[0]);
}

void wgl_CopyTexImage2D(GLenum target, GLint level, GLenum internalformat, GLint x, GLint y, GLsizei width, GLsizei height, GLint border)
{
	if (PrepareTextureCommand(target))
	{
		GLenum fmt = (internalformat == GL_RGB || internalformat == FF_RGB8 || internalformat == 3) ? GL_RGB : GL_RGBA;

		// with texture coordinates from 0 to 1 a smaller copy looks the same
		glCopyTexImage2D(target, level, fmt, Scaled(x), Scaled(y), Scaled(width), Scaled(height), border);
	}
}

void wgl_CopyTexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint x, GLint y, GLsizei width, GLsizei height)
{
	if (PrepareTextureCommand(target))
	{
		glCopyTexSubImage2D(target, level, xoffset, yoffset, x, y, width, height);
	}
}

void wgl_DeleteTextures(GLsizei n, const GLuint *textures)
{
	int i, unit;

	wgl_Flush();
	if (!EnsureContext())
	{
		return;
	}
	for (i = 0; i < n; i++)
	{
		for (unit = 0; unit < 2; unit++)
		{
			if (wgl.applied.texture[unit] == textures[i])
			{
				wgl.applied.texture[unit] = 0;
			}
			if (wgl.cur.texture[unit] == textures[i])
			{
				wgl.cur.texture[unit] = 0;
				DIRTY();
			}
		}
	}
	glDeleteTextures(n, textures);
}

void wgl_Clear(GLbitfield mask)
{
	wgl_Flush();
	if (!EnsureContext())
	{
		return;
	}
	// clearing honours the scissor box and the write masks
	BindTarget();
	ApplyPipeline(&wgl.cur, 0);
	glClear(mask);
}

void wgl_ClearDepth(double depth)
{
	if (EnsureContext())
	{
		glClearDepthf((GLfloat)depth);
	}
}

void wgl_ReadPixels(GLint x, GLint y, GLsizei width, GLsizei height, GLenum format, GLenum type, void *pixels)
{
	GLint align = 4;

	wgl_Flush();
	if (!EnsureContext() || width <= 0 || height <= 0)
	{
		return;
	}

	if (format == FF_DEPTH_COMPONENT)
	{
		// WebGL can't read depth. Report "occluded", so nothing (flares) is
		// ever revealed through walls.
		if (type == GL_FLOAT)
		{
			memset(pixels, 0, sizeof(GLfloat) * width * height);
		}
		return;
	}
	if (type != GL_UNSIGNED_BYTE)
	{
		return;
	}
	BindTarget();   // screenshots read the scene before gamma, like on desktop
	if (format == GL_RGBA)
	{
		glReadPixels(x, y, width, height, GL_RGBA, GL_UNSIGNED_BYTE, pixels);
		return;
	}
	if (format == GL_RGB)
	{
		unsigned char *rgba = malloc((size_t)width * height * 4);
		unsigned char *out  = pixels;
		int           row, col, pitch;

		if (!rgba)
		{
			return;
		}
		glGetIntegerv(GL_PACK_ALIGNMENT, &align);
		pitch = (width * 3 + align - 1) & ~(align - 1);
		glPixelStorei(GL_PACK_ALIGNMENT, 4);
		glReadPixels(x, y, width, height, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
		glPixelStorei(GL_PACK_ALIGNMENT, align);
		for (row = 0; row < height; row++)
		{
			for (col = 0; col < width; col++)
			{
				memcpy(out + row * pitch + col * 3, rgba + ((size_t)row * width + col) * 4, 3);
			}
		}
		free(rgba);
	}
}

void wgl_Finish(void)
{
	wgl_Flush();
}

void wgl_BindFramebuffer(GLenum target, GLuint framebuffer)
{
	wgl_Flush();
	(void)target;
	// framebuffer 0 means "the screen", which is our scene target when gamma is on
	wgl.rendererFbo = framebuffer;
}

void wgl_BlitFramebuffer(GLint srcX0, GLint srcY0, GLint srcX1, GLint srcY1, GLint dstX0, GLint dstY0, GLint dstX1, GLint dstY1, GLbitfield mask, GLenum filter)
{
	wgl_Flush();
	if (EnsureContext())
	{
		BindTarget();
		ApplyPipeline(&wgl.cur, 0);
		glBlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter);
	}
}

void wgl_UseProgram(GLuint program)
{
	// the renderer's own GLSL programs are desktop GLSL and never enabled here
	(void)program;
}

/*
 * Queries
 */

const GLubyte *wgl_GetString(GLenum name)
{
	EnsureContext();
	switch (name)
	{
	case GL_VERSION:
		// what the renderer can use: GL 2.1 level features through this backend
		return (const GLubyte *)"2.1 etjs WebGL2";
	case GL_SHADING_LANGUAGE_VERSION:
		return (const GLubyte *)"1.20";
	case GL_EXTENSIONS:
		return (const GLubyte *)wgl.extensions;
	default:
		return glGetString(name);
	}
}

const GLubyte *wgl_GetStringi(GLenum name, GLuint index)
{
	(void)name;
	(void)index;
	return NULL;
}

void wgl_GetIntegerv(GLenum pname, GLint *data)
{
	if (!EnsureContext())
	{
		*data = 0;
		return;
	}
	switch (pname)
	{
	case FF_MAX_TEXTURE_UNITS:
		*data = 2;
		return;
	case FF_NUM_EXTENSIONS:
		*data = 0;
		return;
	default:
		glGetIntegerv(pname, data);
	}
}

void wgl_GetFloatv(GLenum pname, GLfloat *data)
{
	if (!EnsureContext() || (pname == FF_MAX_ANISOTROPY && !wgl.anisotropy))
	{
		*data = 0.f;
		return;
	}
	glGetFloatv(pname, data);
}

GLenum wgl_GetError(void)
{
	// glGetError is a synchronous round trip to the GPU process
	return GL_NO_ERROR;
}

/*
 * Inert ARB shader-object entry points
 */

unsigned int wgl_ArbCreate(void)
{
	return 0;
}

unsigned int wgl_ArbCreateShader(GLenum type)
{
	(void)type;
	return 0;
}

void wgl_ArbObject(unsigned int obj)
{
	(void)obj;
}

void wgl_ArbObjects(unsigned int a, unsigned int b)
{
	(void)a;
	(void)b;
}

void wgl_ArbShaderSource(unsigned int obj, GLsizei count, const char **string, const GLint *length)
{
	(void)obj;
	(void)count;
	(void)string;
	(void)length;
}

void wgl_ArbGetParameteriv(unsigned int obj, GLenum pname, GLint *params)
{
	(void)obj;
	(void)pname;
	if (params)
	{
		*params = 0;
	}
}

void wgl_ArbGetInfoLog(unsigned int obj, GLsizei maxLength, GLsizei *length, char *infoLog)
{
	(void)obj;
	if (length)
	{
		*length = 0;
	}
	if (infoLog && maxLength > 0)
	{
		infoLog[0] = '\0';
	}
}

/*
 * Dropped calls
 */

void wgl_Ignore0(void)
{
}

void wgl_Ignore1(GLenum a)
{
	(void)a;
}

void wgl_Ignore2(GLenum a, GLenum b)
{
	(void)a;
	(void)b;
}

void wgl_IgnoreFloat(GLfloat a)
{
	(void)a;
}

void wgl_IgnorePointer(const void *a)
{
	(void)a;
}

void wgl_IgnoreQuery(GLenum target, GLenum pname, GLint *params)
{
	(void)target;
	(void)pname;
	if (params)
	{
		*params = 0;
	}
}

void wgl_IgnoreDebugCallback(void *callback, const void *user)
{
	(void)callback;
	(void)user;
}

#endif // __EMSCRIPTEN__
