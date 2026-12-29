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
 * @file sv_cl_etpro.c
 * @brief What tvgame counts in an ETPro recording (kills, stats, time played:
 * tvg_etpro.c) is in no message of it, so a jump would lose it. Each point of
 * the recording that sv_cl_demo.c saves gets the counts of that moment, and a
 * jump shows tvgame the snapshots it passes over.
 */

#include "server.h"
#include "sv_cl_etpro.h"
#include "../tvgame/tvg_etpro.h"

typedef struct etproPoint_s
{
	struct etproPoint_s *next;
	int offset;               ///< in the recording, of the point
	int size;
	byte data[];
} etproPoint_t;

static struct
{
	char demoName[MAX_QPATH]; ///< whose they are
	etproPoint_t *points;
} etpro;

/**
 * @brief Whether the recording is of another mod than ET: Legacy, as tvgame sees it
 */
static qboolean SV_CL_ETPro_Active(void)
{
	const char *info = svcl.gameState.stringData + svcl.gameState.stringOffsets[CS_SERVERINFO];

	return gvm && svclc.demo.file && svcls.firstSnap && Q_stricmp(Info_ValueForKey(info, "gamename"), "legacy");
}

/**
 * @brief Keeps the counts of now for the point just saved
 * @param[in] offset of the point in the recording
 */
void SV_CL_ETPro_SavePoint(int offset)
{
	etproPoint_t *point;
	int          size;

	if (Q_stricmp(etpro.demoName, svclc.demo.demoName))
	{
		while ((point = etpro.points))
		{
			etpro.points = point->next;
			free(point);
		}
		Q_strncpyz(etpro.demoName, svclc.demo.demoName, sizeof(etpro.demoName));
	}

	if (!SV_CL_ETPro_Active() || (size = VM_Call(gvm, GAME_ETPRO_SAVESTATE, NULL, 0)) <= 0
	    || !(point = malloc(sizeof(*point) + size)))
	{
		return;
	}
	VM_Call(gvm, GAME_ETPRO_SAVESTATE, point->data, size);
	point->offset = offset;
	point->size   = size;
	point->next   = etpro.points;
	etpro.points  = point;
}

/**
 * @brief Gives tvgame, just started at a saved point, the counts of then
 * @param[in] offset of the point in the recording
 */
void SV_CL_ETPro_LoadPoint(int offset)
{
	const etproPoint_t *point;

	if (!gvm || Q_stricmp(etpro.demoName, svclc.demo.demoName))
	{
		return;
	}
	for (point = etpro.points; point; point = point->next)
	{
		if (point->offset == offset)
		{
			VM_Call(gvm, GAME_ETPRO_LOADSTATE, point->data, point->size);
			return;
		}
	}
}

/**
 * @brief Shows tvgame the snapshot that a jump is about to pass over: the
 * players, and those of its entities that are events
 */
void SV_CL_ETPro_SkipFrame(void)
{
	static entityState_t events[256];
	int                  i, count = 0;

	if (!SV_CL_ETPro_Active())
	{
		return;
	}
	for (i = 0; i < svcl.snap.numEntities && count < (int)ARRAY_LEN(events); i++)
	{
		const entityState_t *ent = &svcl.parseEntities[(svcl.snap.parseEntitiesNum + i) & (SV_CL_PARSE_ENTITIES - 1)];

		// in the original game's numbers they start one earlier than in ours
		if (ent->eType >= ET_EVENTS - 1)
		{
			events[count++] = *ent;
		}
	}
	VM_Call(gvm, GAME_ETPRO_SKIPFRAME, svcl.serverTime, events, count);
}
