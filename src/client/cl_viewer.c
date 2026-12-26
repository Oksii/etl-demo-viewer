/*
 * Wolfenstein: Enemy Territory GPL Source Code
 * Copyright (C) 1999-2010 id Software LLC, a ZeniMax Media company.
 *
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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with ET: Legacy. If not, see <http://www.gnu.org/licenses/>.
 *
 * In addition, Wolfenstein: Enemy Territory GPL Source Code is also
 * subject to certain additional terms. You should have received a copy
 * of these additional terms immediately following the terms and conditions
 * of the GNU General Public License which accompanied the source code.
 * If not, please request a copy in writing from id Software at the address below.
 *
 * id Software LLC, c/o ZeniMax Media Inc., Suite 120, Rockville, Maryland 20850 USA.
 */
/**
 * @file cl_viewer.c
 * @brief What a web page around the engine can do with a TV recording or a
 * player's demo: play from anywhere, pause, change speed, follow a player (in
 * a player's demo only that one). Browser builds only.
 */

#include "client.h"

#ifdef __EMSCRIPTEN__
#include <emscripten.h>

extern void SV_CL_DemoTimes(int *first, int *last);
extern void SV_CL_DemoGrown(void);
extern qboolean SV_CL_DemoEnded(void);
extern void SV_CL_DemoMoveViewer(const vec3_t origin);
extern qboolean IN_IsConsoleKey(keyNum_t key, int character);

#define END_MARGIN   150    ///< ms before the last snapshot: running out of them ends playback
#define GOES_ON      10000  ///< ms there have to be again, once a recording that is still written ran out
#define FOLLOW_RETRY 250

static struct
{
	qboolean paused;
	qboolean ended;
	qboolean live;           ///< the recording is still being written
	qboolean waiting;        ///< for more of it
	int slot;                ///< who to follow, -1 for the free camera
	int followTime;          ///< cls.realtime of the last try
	int jump;                ///< frames until a jump asked for has begun
	vec3_t origin;           ///< where the last picture was taken from
	vec3_t angles;
} viewer = { qfalse, qfalse, qfalse, qfalse, -1, 0, 0, { 0.f, 0.f, 0.f }, { 0.f, 0.f, 0.f } };

#define FLY_SPEED    640.f  ///< as fast as a spectator flies
#define FLY_FASTER   2.8f   ///< and with sprint
#define FLY_REACTION 8.f    ///< how quickly it gets there, per second

/// Bits of Viewer_Fly
#define FLY_FORWARD  1
#define FLY_BACK     2
#define FLY_LEFT     4
#define FLY_RIGHT    8
#define FLY_UP       16
#define FLY_DOWN     32
#define FLY_FAST     64

/**
 * The free camera. It is no spectator of the server's: that one stands still
 * while the match is paused and crawls in slow motion.
 */
static struct
{
	qboolean on;
	int keys;
	vec3_t stick;            ///< forward, right and up from a touch screen, -1 to 1
	vec3_t origin;
	vec3_t velocity;
} camera;

/**
 * @brief When playback starts and ends, in match time
 */
static void CL_ViewerTimes(int *first, int *last)
{
	if (clc.demo.playing)
	{
		*first = dpi.firstTime;
		*last  = dpi.lastTime;
	}
	else
	{
		SV_CL_DemoTimes(first, last);
	}
}

/**
 * @brief The game draws a scene
 * @param[in] scene
 */
void CL_ViewerScene(refdef_t *scene)
{
	if (scene->rdflags & RDF_NOWORLDMODEL)
	{
		return;
	}
	VectorCopy(scene->vieworg, viewer.origin);
	vectoangles(scene->viewaxis[0], viewer.angles);
	if (camera.on)
	{
		// closed doors hide what is behind them from where the server thinks we are
		Com_Memset(scene->areamask, 0, sizeof(scene->areamask));
	}
}

/**
 * @brief Moves the camera, sliding along walls
 * @param[in] seconds
 */
static void CL_ViewerFly(float seconds)
{
	static vec3_t mins = { -6.f, -6.f, -6.f }, maxs = { 6.f, 6.f, 6.f };
	trace_t       trace;
	vec3_t        end;
	int           bump;

	for (bump = 0; bump < 4 && seconds > 0.f; bump++)
	{
		VectorMA(camera.origin, seconds, camera.velocity, end);
		CM_BoxTrace(&trace, camera.origin, end, mins, maxs, 0, MASK_PLAYERSOLID & ~CONTENTS_BODY, qfalse);
		if (trace.startsolid)
		{
			VectorCopy(end, camera.origin); // it began in a wall: let it out
			return;
		}
		VectorCopy(trace.endpos, camera.origin);
		if (trace.fraction == 1.f)
		{
			return;
		}
		seconds *= 1.f - trace.fraction;
		VectorMA(camera.velocity, -1.001f * DotProduct(camera.velocity, trace.plane.normal), trace.plane.normal, camera.velocity);
	}
}

/**
 * @brief Every frame: turns and moves the free camera and tells the game of it
 */
void CL_ViewerCamera(void)
{
	extern float sys_frameMsec;
	usercmd_t    unused;
	vec3_t       forward, right, wish;
	float        seconds = sys_frameMsec / 1000.f, reached;
	int          keys    = camera.keys;

	if (!camera.on || cls.state != CA_ACTIVE)
	{
		return;
	}

	Com_Memset(&unused, 0, sizeof(unused));
	CL_MouseMove(&unused);
	cl.viewangles[PITCH] = Com_Clamp(-89.f, 89.f, cl.viewangles[PITCH]);
	cl.viewangles[ROLL]  = 0.f;

	AngleVectors(cl.viewangles, forward, right, NULL);
	VectorScale(forward, !!(keys & FLY_FORWARD) - !!(keys & FLY_BACK), wish);
	VectorMA(wish, !!(keys & FLY_RIGHT) - !!(keys & FLY_LEFT), right, wish);
	wish[2] += !!(keys & FLY_UP) - !!(keys & FLY_DOWN);
	VectorNormalize(wish);
	VectorMA(wish, camera.stick[0], forward, wish);
	VectorMA(wish, camera.stick[1], right, wish);
	wish[2] += camera.stick[2];
	VectorScale(wish, FLY_SPEED * ((keys & FLY_FAST) ? FLY_FASTER : 1.f), wish);

	reached = 1.f - exp(-FLY_REACTION * seconds);
	VectorSubtract(wish, camera.velocity, wish);
	VectorMA(camera.velocity, reached, wish, camera.velocity);
	CL_ViewerFly(seconds);

	if (!clc.demo.playing)
	{
		SV_CL_DemoMoveViewer(camera.origin);
	}
	Cvar_Set("viewer_camera", va("%f %f %f %f %f", camera.origin[0], camera.origin[1], camera.origin[2],
	                             cl.viewangles[PITCH], cl.viewangles[YAW]));
}

/**
 * @brief The keys held in the free camera
 * @param[in] keys FLY_ bits
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Fly(int keys)
{
	camera.keys = keys;
}

/**
 * @brief Moves the free camera as far as a thumb pushes: 1 is as fast as a key
 * @param[in] forward
 * @param[in] right
 * @param[in] up
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Stick(float forward, float right, float up)
{
	VectorSet(camera.stick, forward, right, up);
}

/**
 * @brief Turns the free camera, whatever the mouse settings are
 * @param[in] yaw degrees to the left
 * @param[in] pitch degrees down
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Turn(float yaw, float pitch)
{
	if (camera.on)
	{
		cl.viewangles[YAW]  += yaw;
		cl.viewangles[PITCH] = Com_Clamp(-89.f, 89.f, cl.viewangles[PITCH] + pitch);
	}
}

/**
 * @brief Before every frame: puts back what a jump forgets, and stops at the end
 */
void CL_ViewerFrame(void)
{
	int      first, last;
	qboolean paused, following, ranOut;

	if (viewer.jump)
	{
		viewer.jump--;
	}

	if (cls.state != CA_ACTIVE || !(clc.demo.playing || (com_sv_running && com_sv_running->integer)))
	{
		return;
	}

	CL_ViewerTimes(&first, &last);
	// at speed the last snapshots may never be sent
	ranOut         = last && (SV_CL_DemoEnded() || cl.snap.serverTime >= last - END_MARGIN);
	viewer.ended   = !viewer.live && ranOut;
	viewer.waiting = viewer.live && (ranOut || (viewer.waiting && last - cl.snap.serverTime < GOES_ON));
	if (viewer.waiting && com_timescale->value > 1.f)
	{
		Cvar_Set("timescale", "1"); // it caught up
	}

	if (clc.demo.playing)
	{
		// one picture at 16x is a step of 270 ms, and reading past the end is final
		viewer.ended = cl.snap.serverTime >= last - END_MARGIN - 2 * cls.frametime;
		if ((viewer.paused || viewer.ended) != (cl_freezeDemo->integer != 0))
		{
			CL_PauseDemo_f();
		}
		return;
	}

	following = viewer.slot < 0 ? !(cl.snap.ps.pm_flags & PMF_FOLLOW) : ((cl.snap.ps.pm_flags & PMF_FOLLOW) && cl.snap.ps.clientNum == viewer.slot);
	// a player in limbo can't be followed yet, so keep asking
	if (!following && abs(cls.realtime - viewer.followTime) >= FOLLOW_RETRY)
	{
		viewer.followTime = cls.realtime;
		CL_AddReliableCommand(viewer.slot < 0 ? "follow" : va("follow %i", viewer.slot)); // without a name it stops
	}

	paused = viewer.paused || viewer.ended || viewer.waiting;
	if (paused != (cl_paused->integer != 0))
	{
		Cvar_Set("cl_paused", paused ? "1" : "0");
	}
}

/**
 * @brief Viewer_Seek
 * @param[in] msec since the start of the recording
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Seek(int msec)
{
	int first, last;

	CL_ViewerTimes(&first, &last);
	if (clc.demo.playing)
	{
		Cbuf_AddText(va("seekservertime %i\n", MIN(first + MAX(0, msec), MAX(first, last - END_MARGIN))));
	}
	else
	{
		Cbuf_AddText(va("tv seek %i\n", first + MAX(0, msec)));
	}
	viewer.jump = 2; // the next frame runs it
}

/**
 * @brief Plays another TV recording in place of this one, the way a jump
 * starts this one again
 * @param[in] name without folder and extension
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Play(const char *name)
{
	Cbuf_AddText(va("tv demo %s\n", name));
	viewer.ended = qfalse;
	viewer.jump  = 2; // the next frame runs it
}

/**
 * @brief Whether the TV recording is still being written, and that whole
 * messages were added to its file. Say so before it plays, too
 * @param[in] live
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Grown(int live)
{
	viewer.live = live ? qtrue : qfalse;
	SV_CL_DemoGrown();
}

/**
 * @brief Viewer_Pause
 * @param[in] pause
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Pause(int pause)
{
	viewer.paused = pause ? qtrue : qfalse;
}

/**
 * @brief Viewer_Speed
 * @param[in] speed 1 is as it was played
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Speed(float speed)
{
	Cvar_Set("timescale", va("%f", Com_Clamp(0.1f, 16.f, speed)));
}

/**
 * @brief Look at the player followed from outside. The settings are the
 * game's own, which it guards as cheats in a match
 * @param[in] outside
 * @param[in] angle around the player, 0 is from behind
 * @param[in] range
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Outside(int outside, float angle, float range)
{
	Cvar_Set("cg_thirdPerson", outside ? "1" : "0");
	Cvar_Set("cg_thirdPersonAngle", va("%f", angle));
	Cvar_Set("cg_thirdPersonRange", va("%f", range));
}

/**
 * @brief Viewer_Follow
 * @param[in] slot the player's, or -1 for the free camera, from where the view is now.
 * In a player's demo any is that player
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Follow(int slot)
{
	viewer.slot       = slot < MAX_CLIENTS ? slot : -1;
	viewer.followTime = cls.realtime - FOLLOW_RETRY;

	if (viewer.slot >= 0)
	{
		camera.on = qfalse;
		Cvar_Set("viewer_camera", "");
	}
	else if (!camera.on)
	{
		camera.on = qtrue;
		VectorCopy(viewer.origin, camera.origin);
		VectorClear(camera.velocity);
		VectorCopy(viewer.angles, cl.viewangles);
		cl.viewangles[PITCH] = AngleNormalize180(cl.viewangles[PITCH]);
	}
}

/**
 * @param[in] ent
 * @return qtrue for a player on their feet or waiting for a revive. The gibbed
 * are ET_INVISIBLE, and those in limbo are not sent
 */
static qboolean CL_ViewerIsAlive(const entityState_t *ent)
{
	return ent->eType == ET_PLAYER && ent->number < MAX_CLIENTS;
}

/**
 * @brief Viewer_Alive
 * @param[in] slot
 * @return qtrue if that player is on their feet or waiting for a revive
 */
EMSCRIPTEN_KEEPALIVE int Viewer_Alive(int slot)
{
	int i;

	for (i = 0; cls.state == CA_ACTIVE && i < cl.snap.numEntities; i++)
	{
		const entityState_t *ent = &cl.parseEntities[(cl.snap.parseEntitiesNum + i) & (MAX_PARSE_ENTITIES - 1)];

		if (ent->number == slot)
		{
			return CL_ViewerIsAlive(ent);
		}
	}
	// the one in view is not among them
	return cls.state == CA_ACTIVE && (cl.snap.ps.pm_flags & PMF_FOLLOW) && !(cl.snap.ps.pm_flags & PMF_LIMBO)
	       && cl.snap.ps.clientNum == slot && cl.snap.ps.stats[STAT_HEALTH] > GIB_HEALTH;
}

/**
 * @brief Who is closest to the view
 * @return the player's slot, -1 if nobody is alive
 */
EMSCRIPTEN_KEEPALIVE int Viewer_Nearest(void)
{
	int   i, nearest = -1;
	float distance, least = 0.f;

	if (clc.demo.playing)
	{
		return cl.snap.ps.clientNum; // nobody else to follow
	}

	for (i = 0; cls.state == CA_ACTIVE && i < cl.snap.numEntities; i++)
	{
		const entityState_t *ent = &cl.parseEntities[(cl.snap.parseEntitiesNum + i) & (MAX_PARSE_ENTITIES - 1)];

		if (!CL_ViewerIsAlive(ent))
		{
			continue;
		}
		distance = VectorDistanceSquared(ent->pos.trBase, viewer.origin);
		if (nearest < 0 || distance < least)
		{
			nearest = ent->number;
			least   = distance;
		}
	}
	return nearest;
}

/**
 * @brief Viewer_ConsoleIsOpen
 */
static qboolean Viewer_ConsoleIsOpen(void)
{
	return (Key_GetCatcher() & KEYCATCH_CONSOLE) != 0;
}

/**
 * @brief Viewer_ToggleConsole
 */
EMSCRIPTEN_KEEPALIVE void Viewer_ToggleConsole(void)
{
	Con_ToggleConsole_f();
}

/**
 * @brief A key or mouse button. Only the console takes any: `, the keys in
 * cl_consoleKeys and those bound to toggleconsole open it, and while it is
 * open it gets the rest
 * @param[in] name as bind has it, empty if it has no name
 * @param[in] down
 * @param[in] character what it types, 0 for nothing
 * @return qtrue if the page should leave the key alone
 */
EMSCRIPTEN_KEEPALIVE int Viewer_Key(const char *name, int down, int character)
{
	int      key    = Key_StringToKeynum(name);
	qboolean isOpen = Viewer_ConsoleIsOpen();

	if (down && key > 0)
	{
		// a letter bound to it has to be typed in it too
		if (IN_IsConsoleKey(key, character) || (!Q_stricmp(Key_GetBinding(key), "toggleconsole") && !(isOpen && character)))
		{
			Con_ToggleConsole_f();
			return qtrue;
		}
	}
	if (key >= 0 && (isOpen || (!down && keys[key].down)))
	{
		Com_QueueEvent(0, SE_KEY, key, down, 0, NULL);
	}
	if (isOpen && down && character)
	{
		Com_QueueEvent(0, SE_CHAR, character, 0, 0, NULL);
	}
	return isOpen;
}

/**
 * @brief Where playback is
 * @return JSON. time and length are ms since the recording's start; slot is the
 * player in view, -1 in the free camera, and wanted the one asked for;
 * origin is where the view is, in map units, and angles its pitch and yaw
 */
EMSCRIPTEN_KEEPALIVE const char *Viewer_State(void)
{
	int first, last, active = cls.state == CA_ACTIVE && !viewer.jump;
	int slot   = active && (cl.snap.ps.pm_flags & PMF_FOLLOW) ? cl.snap.ps.clientNum : -1;
	int wanted = viewer.slot;

	if (clc.demo.playing)
	{
		slot = wanted = active && !camera.on ? cl.snap.ps.clientNum : -1;
	}
	CL_ViewerTimes(&first, &last);
	return va("{\"active\":%i,\"time\":%i,\"length\":%i,\"slot\":%i,\"wanted\":%i,\"paused\":%i,\"ended\":%i,\"live\":%i,\"waiting\":%i,\"speed\":%f,\"console\":%i,\"origin\":[%f,%f,%f],\"angles\":[%f,%f]}",
	          active, active ? MAX(0, cl.serverTime - first) : -1, last ? last - first : 0,
	          slot, wanted,
	          viewer.paused, viewer.ended, viewer.live, viewer.waiting, com_timescale->value, Viewer_ConsoleIsOpen(),
	          viewer.origin[0], viewer.origin[1], viewer.origin[2],
	          AngleNormalize180(viewer.angles[PITCH]), AngleNormalize180(viewer.angles[YAW]));
}

/**
 * @brief Who is in the match right now
 * @return a line per player: slot, team (1 Axis, 2 Allies, 3 spectator), name with its colours
 */
EMSCRIPTEN_KEEPALIVE const char *Viewer_Players(void)
{
	static char players[MAX_CLIENTS * (MAX_NAME_LENGTH + 16)];
	int         i;

	players[0] = '\0';
	for (i = 0; cls.state == CA_ACTIVE && i < MAX_CLIENTS; i++)
	{
		const char *info = cl.gameState.stringData + cl.gameState.stringOffsets[CS_PLAYERS + i];

		if (info[0])
		{
			Q_strcat(players, sizeof(players), va("%i %i ", i, Q_atoi(Info_ValueForKey(info, "t"))));
			Q_strcat(players, sizeof(players), va("%s\n", Info_ValueForKey(info, "n")));
		}
	}
	return players;
}

/**
 * @brief A setting of the server a recording or demo is from, so the page can
 * fetch the map before the game starts
 * @param[in] path of the recording or its first part, in the page's file system
 * @param[in] name such as mapname, or sv_referencedPakNames: folder/name, a space between them
 * @return empty if it doesn't say
 */
EMSCRIPTEN_KEEPALIVE const char *Viewer_RecordingInfo(const char *path, const char *name)
{
	static byte data[MAX_MSGLEN];
	static char value[BIG_INFO_VALUE];
	char        key[MAX_CVAR_VALUE_STRING];
	FILE        *file = fopen(path, "rb");
	int         header[2];

	Com_sprintf(key, sizeof(key), "\\%s\\", name);
	value[0] = '\0';
	while (file && !value[0] && fread(header, 4, 2, file) == 2)
	{
		msg_t msg;
		int   size = LittleLong(header[1]);
		int   cmd;

		if (size < 0 || size > MAX_MSGLEN || fread(data, 1, size, file) != size)
		{
			break;
		}
		MSG_Init(&msg, data, sizeof(data));
		msg.cursize = size;
		MSG_Bitstream(&msg);
		MSG_ReadLong(&msg);
		cmd = MSG_ReadByte(&msg);
		if (cmd == svc_gamestate)
		{
			MSG_ReadLong(&msg);
			cmd = MSG_ReadByte(&msg);
		}
		// it is a configstring or the server command that sets one
		while (!value[0] && msg.readcount <= msg.cursize && (cmd == svc_configstring || cmd == svc_serverCommand))
		{
			const char *text, *found;

			if (cmd == svc_configstring)
			{
				MSG_ReadShort(&msg);
				text = MSG_ReadBigString(&msg);
			}
			else
			{
				MSG_ReadLong(&msg);
				text = MSG_ReadString(&msg);
			}
			found = strstr(text, key);
			if (found)
			{
				Q_strncpyz(value, found + strlen(key), sizeof(value));
				value[strcspn(value, "\\\"")] = '\0';
			}
			cmd = MSG_ReadByte(&msg);
		}
	}
	if (file)
	{
		fclose(file);
	}
	return value;
}
#endif
