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
 * @file tvg_etpro.h
 * @brief Plays recordings of ETPro servers: tvg_etpro.c, and sv_cl_etpro.c in the
 * engine. For any other recording none of this does anything.
 */
#ifndef INCLUDE_TVG_ETPRO_H
#define INCLUDE_TVG_ETPRO_H

// exports for the engine, next to those of gameExport_t: what is counted has to survive a jump
#define GAME_ETPRO_SKIPFRAME 1001 ///< ( int levelTime, const entityState_t *events, int count ); // a snapshot nobody sees
#define GAME_ETPRO_SAVESTATE 1002 ///< ( void *data, int size ); // return its size, data NULL to only ask, 0 for none
#define GAME_ETPRO_LOADSTATE 1003 ///< ( const void *data, int size );

#ifdef GAMEDLL
intptr_t ETPro_Main(intptr_t command, intptr_t arg0, intptr_t arg1, intptr_t arg2);
void ETPro_Init(int restart);
void ETPro_Shutdown(int restart);
void ETPro_RunFrame(void);
qboolean ETPro_GetPlayerstate(int clientNum, playerState_t *ps);
qboolean ETPro_ServerCommand(char *cmd, int size);
qboolean ETPro_SendScore(int clientNum);
#endif

#endif // #ifndef INCLUDE_TVG_ETPRO_H
