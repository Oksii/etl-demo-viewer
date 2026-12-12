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
 * @file tr_webgl.h
 * @brief WebGL2 backend for the vanilla renderer (Emscripten builds)
 *
 * The vanilla renderer is written against fixed-function OpenGL 1.x with
 * client-side vertex arrays. WebGL has neither. Instead of a generic GL
 * emulation, the renderer's GL calls are redirected here (by the macros
 * below, included from tr_local.h after the GL headers):
 *
 * - fixed-function state is tracked on the CPU and turned into a small set of
 *   GLSL ES 3.0 shader variants;
 * - draws are recorded with a snapshot of the state they need and their
 *   vertex data is copied into one arena, which is uploaded in a single call
 *   when the batch is flushed (end of frame, or before anything that reads or
 *   changes GPU objects). Re-uploading per draw stalls the GPU, badly so on
 *   ANGLE/Metal;
 * - on replay only the state that changed is sent to WebGL.
 */

#ifndef INCLUDE_TR_WEBGL_H
#define INCLUDE_TR_WEBGL_H

#ifdef __EMSCRIPTEN__

// Submit batched draws. Called before any read-back and after every frame.
void wgl_Flush(void);
// Finish a rendered frame: flush and apply the gamma pass to the canvas.
void wgl_Present(void);
// The game's gamma ramp (from GLimp_SetGamma).
void wgl_SetGamma(const unsigned char *red, const unsigned char *green, const unsigned char *blue);

int wgl_HasExtension(const char *name);

// fixed-function emulation
void wgl_Begin(GLenum mode);
void wgl_End(void);
void wgl_Vertex2f(GLfloat x, GLfloat y);
void wgl_Vertex3f(GLfloat x, GLfloat y, GLfloat z);
void wgl_Vertex3fv(const GLfloat *v);
void wgl_TexCoord2f(GLfloat s, GLfloat t);
void wgl_TexCoord2fv(const GLfloat *v);
void wgl_Color3f(GLfloat r, GLfloat g, GLfloat b);
void wgl_Color3fv(const GLfloat *v);
void wgl_Color4f(GLfloat r, GLfloat g, GLfloat b, GLfloat a);
void wgl_Color4fv(const GLfloat *v);
void wgl_Color4ubv(const GLubyte *v);
void wgl_MatrixMode(GLenum mode);
void wgl_LoadMatrixf(const GLfloat *m);
void wgl_LoadIdentity(void);
void wgl_PushMatrix(void);
void wgl_PopMatrix(void);
void wgl_Ortho(double left, double right, double bottom, double top, double zNear, double zFar);
void wgl_Translatef(GLfloat x, GLfloat y, GLfloat z);
void wgl_VertexPointer(GLint size, GLenum type, GLsizei stride, const void *ptr);
void wgl_TexCoordPointer(GLint size, GLenum type, GLsizei stride, const void *ptr);
void wgl_ColorPointer(GLint size, GLenum type, GLsizei stride, const void *ptr);
void wgl_EnableClientState(GLenum array);
void wgl_DisableClientState(GLenum array);
void wgl_ClientActiveTexture(GLenum unit);
void wgl_ActiveTexture(GLenum unit);
void wgl_TexEnvf(GLenum target, GLenum pname, GLfloat param);
void wgl_TexEnvi(GLenum target, GLenum pname, GLint param);
void wgl_AlphaFunc(GLenum func, GLfloat ref);
void wgl_Fogf(GLenum pname, GLfloat param);
void wgl_Fogi(GLenum pname, GLint param);
void wgl_Fogfv(GLenum pname, const GLfloat *params);
void wgl_ClipPlane(GLenum plane, const double *equation);
void wgl_LockArrays(GLint first, GLsizei count);
void wgl_UnlockArrays(void);
void wgl_Ignore0(void);
void wgl_Ignore1(GLenum a);
void wgl_Ignore2(GLenum a, GLenum b);
void wgl_IgnoreFloat(GLfloat a);
void wgl_IgnorePointer(const void *a);
void wgl_IgnoreQuery(GLenum target, GLenum pname, GLint *params);
void wgl_IgnoreDebugCallback(void *callback, const void *user);

// pipeline state (recorded with each draw)
void wgl_Enable(GLenum cap);
void wgl_Disable(GLenum cap);
void wgl_BlendFunc(GLenum src, GLenum dst);
void wgl_DepthFunc(GLenum func);
void wgl_DepthMask(GLboolean flag);
void wgl_DepthRange(double zNear, double zFar);
void wgl_CullFace(GLenum mode);
void wgl_PolygonOffset(GLfloat factor, GLfloat units);
void wgl_ColorMask(GLboolean r, GLboolean g, GLboolean b, GLboolean a);
void wgl_Scissor(GLint x, GLint y, GLsizei w, GLsizei h);
void wgl_Viewport(GLint x, GLint y, GLsizei w, GLsizei h);
void wgl_StencilFunc(GLenum func, GLint ref, GLuint mask);
void wgl_StencilOp(GLenum sfail, GLenum dpfail, GLenum dppass);
void wgl_StencilMask(GLuint mask);
void wgl_BindTexture(GLenum target, GLuint texture);

// draws
void wgl_DrawElements(GLenum mode, GLsizei count, GLenum type, const void *indices);
void wgl_DrawArrays(GLenum mode, GLint first, GLsizei count);

// commands that flush pending draws first
void wgl_Clear(GLbitfield mask);
void wgl_ClearDepth(double depth);
void wgl_TexImage2D(GLenum target, GLint level, GLint internalformat, GLsizei width, GLsizei height, GLint border, GLenum format, GLenum type, const void *pixels);
void wgl_TexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLsizei width, GLsizei height, GLenum format, GLenum type, const void *pixels);
void wgl_TexParameterf(GLenum target, GLenum pname, GLfloat param);
void wgl_TexParameteri(GLenum target, GLenum pname, GLint param);
void wgl_TexParameterfv(GLenum target, GLenum pname, const GLfloat *params);
void wgl_CopyTexImage2D(GLenum target, GLint level, GLenum internalformat, GLint x, GLint y, GLsizei width, GLsizei height, GLint border);
void wgl_CopyTexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint x, GLint y, GLsizei width, GLsizei height);
void wgl_DeleteTextures(GLsizei n, const GLuint *textures);
void wgl_ReadPixels(GLint x, GLint y, GLsizei width, GLsizei height, GLenum format, GLenum type, void *pixels);
void wgl_Finish(void);
void wgl_BindFramebuffer(GLenum target, GLuint framebuffer);
void wgl_BlitFramebuffer(GLint srcX0, GLint srcY0, GLint srcX1, GLint srcY1, GLint dstX0, GLint dstY0, GLint dstX1, GLint dstY1, GLbitfield mask, GLenum filter);
void wgl_UseProgram(GLuint program);

// The renderer's ARB shader-object path is never enabled (no
// GL_ARB_fragment_program is reported); these keep it linkable and inert.
unsigned int wgl_ArbCreate(void);
unsigned int wgl_ArbCreateShader(GLenum type);
void wgl_ArbObject(unsigned int obj);
void wgl_ArbObjects(unsigned int a, unsigned int b);
void wgl_ArbShaderSource(unsigned int obj, GLsizei count, const char **string, const GLint *length);
void wgl_ArbGetParameteriv(unsigned int obj, GLenum pname, GLint *params);
void wgl_ArbGetInfoLog(unsigned int obj, GLsizei maxLength, GLsizei *length, char *infoLog);

// queries
const GLubyte *wgl_GetString(GLenum name);
const GLubyte *wgl_GetStringi(GLenum name, GLuint index);
void wgl_GetIntegerv(GLenum pname, GLint *data);
void wgl_GetFloatv(GLenum pname, GLfloat *data);
GLenum wgl_GetError(void);

#ifndef WGL_IMPLEMENTATION

#undef glBegin
#define glBegin wgl_Begin
#undef glEnd
#define glEnd wgl_End
#undef glVertex2f
#define glVertex2f wgl_Vertex2f
#undef glVertex3f
#define glVertex3f wgl_Vertex3f
#undef glVertex3fv
#define glVertex3fv wgl_Vertex3fv
#undef glTexCoord2f
#define glTexCoord2f wgl_TexCoord2f
#undef glTexCoord2fv
#define glTexCoord2fv wgl_TexCoord2fv
#undef glColor3f
#define glColor3f wgl_Color3f
#undef glColor3fv
#define glColor3fv wgl_Color3fv
#undef glColor4f
#define glColor4f wgl_Color4f
#undef glColor4fv
#define glColor4fv wgl_Color4fv
#undef glColor4ubv
#define glColor4ubv wgl_Color4ubv
#undef glMatrixMode
#define glMatrixMode wgl_MatrixMode
#undef glLoadMatrixf
#define glLoadMatrixf wgl_LoadMatrixf
#undef glLoadIdentity
#define glLoadIdentity wgl_LoadIdentity
#undef glPushMatrix
#define glPushMatrix wgl_PushMatrix
#undef glPopMatrix
#define glPopMatrix wgl_PopMatrix
#undef glOrtho
#define glOrtho wgl_Ortho
#undef glTranslatef
#define glTranslatef wgl_Translatef
#undef glVertexPointer
#define glVertexPointer wgl_VertexPointer
#undef glTexCoordPointer
#define glTexCoordPointer wgl_TexCoordPointer
#undef glColorPointer
#define glColorPointer wgl_ColorPointer
#undef glEnableClientState
#define glEnableClientState wgl_EnableClientState
#undef glDisableClientState
#define glDisableClientState wgl_DisableClientState
#undef glClientActiveTexture
#define glClientActiveTexture wgl_ClientActiveTexture
#undef glClientActiveTextureARB
#define glClientActiveTextureARB wgl_ClientActiveTexture
#undef glActiveTexture
#define glActiveTexture wgl_ActiveTexture
#undef glActiveTextureARB
#define glActiveTextureARB wgl_ActiveTexture
#undef glTexEnvf
#define glTexEnvf wgl_TexEnvf
#undef glTexEnvi
#define glTexEnvi wgl_TexEnvi
#undef glAlphaFunc
#define glAlphaFunc wgl_AlphaFunc
#undef glFogf
#define glFogf wgl_Fogf
#undef glFogi
#define glFogi wgl_Fogi
#undef glFogfv
#define glFogfv wgl_Fogfv
#undef glClipPlane
#define glClipPlane wgl_ClipPlane
#undef glLockArraysEXT
#define glLockArraysEXT wgl_LockArrays
#undef glUnlockArraysEXT
#define glUnlockArraysEXT wgl_UnlockArrays

// not supported by WebGL, harmless to drop
#undef glShadeModel
#define glShadeModel wgl_Ignore1
#undef glHint
#define glHint wgl_Ignore2
#undef glPolygonMode
#define glPolygonMode wgl_Ignore2
#undef glLineWidth
#define glLineWidth wgl_IgnoreFloat
#undef glPointSize
#define glPointSize wgl_IgnoreFloat
#undef glRasterPos3fv
#define glRasterPos3fv wgl_IgnorePointer
#undef glPushAttrib
#define glPushAttrib wgl_Ignore1
#undef glPopAttrib
#define glPopAttrib wgl_Ignore0
#undef glCallList
#define glCallList wgl_Ignore1
#undef glListBase
#define glListBase wgl_Ignore1
#undef glDrawBuffer
#define glDrawBuffer wgl_Ignore1
#undef glReadBuffer
#define glReadBuffer wgl_Ignore1
#undef glGetQueryivARB
#define glGetQueryivARB wgl_IgnoreQuery
#undef glDebugMessageCallback
#define glDebugMessageCallback(cb, user) wgl_IgnoreDebugCallback((void *)(cb), (user))
#undef glDebugMessageCallbackARB
#define glDebugMessageCallbackARB(cb, user) wgl_IgnoreDebugCallback((void *)(cb), (user))

#undef glEnable
#define glEnable wgl_Enable
#undef glDisable
#define glDisable wgl_Disable
#undef glBlendFunc
#define glBlendFunc wgl_BlendFunc
#undef glDepthFunc
#define glDepthFunc wgl_DepthFunc
#undef glDepthMask
#define glDepthMask wgl_DepthMask
#undef glDepthRange
#define glDepthRange wgl_DepthRange
#undef glCullFace
#define glCullFace wgl_CullFace
#undef glPolygonOffset
#define glPolygonOffset wgl_PolygonOffset
#undef glColorMask
#define glColorMask wgl_ColorMask
#undef glScissor
#define glScissor wgl_Scissor
#undef glViewport
#define glViewport wgl_Viewport
#undef glStencilFunc
#define glStencilFunc wgl_StencilFunc
#undef glStencilOp
#define glStencilOp wgl_StencilOp
#undef glStencilMask
#define glStencilMask wgl_StencilMask
#undef glBindTexture
#define glBindTexture wgl_BindTexture

#undef glDrawElements
#define glDrawElements wgl_DrawElements
#undef glDrawArrays
#define glDrawArrays wgl_DrawArrays

#undef glClear
#define glClear wgl_Clear
#undef glClearDepth
#define glClearDepth wgl_ClearDepth
#undef glTexImage2D
#define glTexImage2D wgl_TexImage2D
#undef glTexSubImage2D
#define glTexSubImage2D wgl_TexSubImage2D
#undef glTexParameterf
#define glTexParameterf wgl_TexParameterf
#undef glTexParameteri
#define glTexParameteri wgl_TexParameteri
#undef glTexParameterfv
#define glTexParameterfv wgl_TexParameterfv
#undef glCopyTexImage2D
#define glCopyTexImage2D wgl_CopyTexImage2D
#undef glCopyTexSubImage2D
#define glCopyTexSubImage2D wgl_CopyTexSubImage2D
#undef glDeleteTextures
#define glDeleteTextures wgl_DeleteTextures
#undef glReadPixels
#define glReadPixels wgl_ReadPixels
#undef glFinish
#define glFinish wgl_Finish
#undef glFlush
#define glFlush wgl_Finish
#undef glBindFramebuffer
#define glBindFramebuffer wgl_BindFramebuffer
#undef glBindFramebufferEXT
#define glBindFramebufferEXT wgl_BindFramebuffer
#undef glBlitFramebuffer
#define glBlitFramebuffer wgl_BlitFramebuffer
#undef glBlitFramebufferEXT
#define glBlitFramebufferEXT wgl_BlitFramebuffer
#undef glUseProgram
#define glUseProgram wgl_UseProgram
#undef glUseProgramObjectARB
#define glUseProgramObjectARB wgl_UseProgram

// EXT framebuffer objects are core in WebGL2
#undef glBindRenderbufferEXT
#define glBindRenderbufferEXT glBindRenderbuffer
#undef glCheckFramebufferStatusEXT
#define glCheckFramebufferStatusEXT glCheckFramebufferStatus
#undef glDeleteFramebuffersEXT
#define glDeleteFramebuffersEXT glDeleteFramebuffers
#undef glDeleteRenderbuffersEXT
#define glDeleteRenderbuffersEXT glDeleteRenderbuffers
#undef glFramebufferRenderbufferEXT
#define glFramebufferRenderbufferEXT glFramebufferRenderbuffer
#undef glFramebufferTexture2DEXT
#define glFramebufferTexture2DEXT glFramebufferTexture2D
#undef glGenFramebuffersEXT
#define glGenFramebuffersEXT glGenFramebuffers
#undef glGenRenderbuffersEXT
#define glGenRenderbuffersEXT glGenRenderbuffers
#undef glRenderbufferStorageEXT
#define glRenderbufferStorageEXT glRenderbufferStorage
#undef glRenderbufferStorageMultisampleEXT
#define glRenderbufferStorageMultisampleEXT glRenderbufferStorageMultisample

#undef glCreateProgramObjectARB
#define glCreateProgramObjectARB wgl_ArbCreate
#undef glCreateShaderObjectARB
#define glCreateShaderObjectARB wgl_ArbCreateShader
#undef glAttachObjectARB
#define glAttachObjectARB(a, b) wgl_ArbObjects((unsigned int)(a), (unsigned int)(b))
#undef glDetachObjectARB
#define glDetachObjectARB(a, b) wgl_ArbObjects((unsigned int)(a), (unsigned int)(b))
#undef glDeleteObjectARB
#define glDeleteObjectARB(a) wgl_ArbObject((unsigned int)(a))
#undef glCompileShaderARB
#define glCompileShaderARB(a) wgl_ArbObject((unsigned int)(a))
#undef glLinkProgramARB
#define glLinkProgramARB(a) wgl_ArbObject((unsigned int)(a))
#undef glShaderSourceARB
#define glShaderSourceARB(o, n, s, l) wgl_ArbShaderSource((unsigned int)(o), (n), (const char **)(s), (l))
#undef glGetObjectParameterivARB
#define glGetObjectParameterivARB(o, p, v) wgl_ArbGetParameteriv((unsigned int)(o), (p), (v))
#undef glGetInfoLogARB
#define glGetInfoLogARB(o, m, l, s) wgl_ArbGetInfoLog((unsigned int)(o), (m), (l), (char *)(s))

#undef glGetString
#define glGetString wgl_GetString
#undef glGetStringi
#define glGetStringi wgl_GetStringi
#undef glGetIntegerv
#define glGetIntegerv wgl_GetIntegerv
#undef glGetFloatv
#define glGetFloatv wgl_GetFloatv
#undef glGetError
#define glGetError wgl_GetError

// extensions are what this backend implements, not what WebGL lists
#undef GLEW_GET_VAR
#define GLEW_GET_VAR(x) ((GLboolean)wgl_HasExtension(#x))

#endif // WGL_IMPLEMENTATION

#endif // __EMSCRIPTEN__

#endif // INCLUDE_TR_WEBGL_H
