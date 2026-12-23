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
 * @brief What a web page around the engine can do with a TV recording: play
 * from anywhere, pause, change speed, follow a player. Browser builds only.
 */

#include "client.h"

#ifdef __EMSCRIPTEN__
#include <emscripten.h>

extern void SV_CL_DemoTimes(int *first, int *last);
extern qboolean IN_IsConsoleKey(keyNum_t key, int character);

#define END_MARGIN   150    ///< ms before the last snapshot: running out of them ends playback
#define FOLLOW_RETRY 250
#define FOLLOW_WAIT  1000   ///< how long a pause waits for the player to be in view

static struct
{
	qboolean paused;
	qboolean ended;
	int slot;                ///< who to follow, -1 for the free camera
	int followTime;          ///< cls.realtime of the last try
	int followedTime;        ///< cls.realtime when the right view was last there
	int jump;                ///< frames until a jump asked for has begun
	vec3_t origin;           ///< where the last picture was taken from
} viewer = { qfalse, qfalse, -1, 0, 0, 0, { 0.f, 0.f, 0.f } };

/**
 * @brief The game draws a scene
 * @param[in] scene
 */
void CL_ViewerScene(const refdef_t *scene)
{
	if (!(scene->rdflags & RDF_NOWORLDMODEL))
	{
		VectorCopy(scene->vieworg, viewer.origin);
	}
}

/**
 * @brief Before every frame: puts back what a jump forgets, and stops at the end
 */
void CL_ViewerFrame(void)
{
	int      first, last;
	qboolean paused, following;

	if (viewer.jump)
	{
		viewer.jump--;
	}

	if (!com_sv_running || !com_sv_running->integer || cls.state != CA_ACTIVE)
	{
		viewer.followedTime = cls.realtime;
		return;
	}

	SV_CL_DemoTimes(&first, &last);
	viewer.ended = last && cl.snap.serverTime >= last - END_MARGIN;

	following = viewer.slot < 0 || ((cl.snap.ps.pm_flags & PMF_FOLLOW) && cl.snap.ps.clientNum == viewer.slot);
	if (following)
	{
		viewer.followedTime = cls.realtime;
	}
	// a player in limbo can't be followed yet, so keep asking
	if (!following && abs(cls.realtime - viewer.followTime) >= FOLLOW_RETRY)
	{
		viewer.followTime = cls.realtime;
		CL_AddReliableCommand(va("follow %i", viewer.slot));
	}

	// paused, the server takes no commands: first let it follow
	paused = viewer.ended || (viewer.paused && (following || cls.realtime - viewer.followedTime > FOLLOW_WAIT));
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

	SV_CL_DemoTimes(&first, &last);
	Cbuf_AddText(va("tv seek %i\n", first + MAX(0, msec)));
	viewer.jump = 2; // the next frame runs it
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
 * @param[in] slot the player's, or -1 for the free camera, from where the view is now
 */
EMSCRIPTEN_KEEPALIVE void Viewer_Follow(int slot)
{
	viewer.slot       = slot < MAX_CLIENTS ? slot : -1;
	viewer.followTime = cls.realtime - FOLLOW_RETRY;
	viewer.followedTime = cls.realtime;
	if (viewer.slot < 0 && cls.state == CA_ACTIVE)
	{
		CL_AddReliableCommand("follow"); // without a name it stops following
	}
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
 * origin is where the view is, in map units
 */
EMSCRIPTEN_KEEPALIVE const char *Viewer_State(void)
{
	int first, last, active = cls.state == CA_ACTIVE && !viewer.jump;

	SV_CL_DemoTimes(&first, &last);
	return va("{\"active\":%i,\"time\":%i,\"length\":%i,\"slot\":%i,\"wanted\":%i,\"paused\":%i,\"ended\":%i,\"speed\":%f,\"console\":%i,\"origin\":[%f,%f,%f]}",
	          active, active ? MAX(0, cl.serverTime - first) : -1, last ? last - first : 0,
	          active && (cl.snap.ps.pm_flags & PMF_FOLLOW) ? cl.snap.ps.clientNum : -1, viewer.slot,
	          viewer.paused, viewer.ended, com_timescale->value, Viewer_ConsoleIsOpen(),
	          viewer.origin[0], viewer.origin[1], viewer.origin[2]);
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
#endif
