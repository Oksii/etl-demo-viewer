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
 * @file sv_cl_demo.c
 */

#include "server.h"
#include "sv_cl_etpro.h"

/**
  * @brief Dumps the current net message, prefixed by the length
  * @param[in] msg
  * @param[in] headerBytes
  */
void SV_CL_WriteDemoMessage(msg_t *msg, int headerBytes)
{
	int len, swlen;

	// write the packet sequence
	len   = svclc.serverMessageSequence;
	swlen = LittleLong(len);
	(void)FS_Write(&swlen, 4, svclc.demo.file);

	// skip the packet sequencing information
	len   = msg->cursize - headerBytes;
	swlen = LittleLong(len);
	(void)FS_Write(&swlen, 4, svclc.demo.file);
	(void)FS_Write(msg->data + headerBytes, len, svclc.demo.file);
}

/**
  * @brief SV_CL_DemoFilename
  * @param[in] number
  * @param[in] fileName
  */
void SV_CL_DemoFilename(int number, char *fileName)
{
	if (number < 0 || number > 9999)
	{
		Com_sprintf(fileName, MAX_OSPATH, "demo9999");
		return;
	}

	Com_sprintf(fileName, MAX_OSPATH, "demo%04i", number);
}

static char demoName[MAX_OSPATH];

/**
 * @brief SV_CL_Record_f
 */
void SV_CL_Record_f(void)
{
	char name[MAX_OSPATH];
	char *s;

	if (Cmd_Argc() > 2)
	{
		Com_Printf("record <demoname>\n");
		return;
	}

	if (svclc.demo.recording)
	{
		Com_Printf("Already recording.\n");
		return;
	}

	if (svclc.demo.playing)
	{
		Com_Printf("Cannot record while playing demo.\n");
		return;
	}

	if (svcls.state != CA_ACTIVE)
	{
		Com_Printf("You must be in a level to record.\n");
		return;
	}

	if (Cmd_Argc() == 2)
	{
		s = Cmd_Argv(1);
		Q_strncpyz(demoName, s, sizeof(demoName));
		Com_sprintf(name, sizeof(name), "tvdemos/%s.%s%d", demoName, SVCLDEMOEXT, PROTOCOL_VERSION);
	}
	else
	{
		int number, len;

		// scan for a free demo name
		for (number = 0; number <= 9999; number++)
		{
			SV_CL_DemoFilename(number, demoName);
			Com_sprintf(name, sizeof(name), "tvdemos/%s.%s%d", demoName, SVCLDEMOEXT, PROTOCOL_VERSION);

			len = FS_FileExists(name);
			if (len <= 0)
			{
				break;  // file doesn't exist
			}
		}
	}

	SV_CL_Record(name);
}

/**
 * @brief SV_CL_Record
 * @param[in] name
 */
void SV_CL_Record(const char *name)
{
	int            i;
	msg_t          buf;
	byte           bufData[MAX_MSGLEN];
	entityState_t  *ent;
	entityState_t  nullstate;
	entityShared_t *entShared;
	entityShared_t nullstateShared;
	sharedEntity_t *svent;
	char           *s;
	int            len;

	// open the demo file
	Com_Printf("Recording to %s.\n", name);
	svclc.demo.file = FS_FOpenFileWrite(name);
	if (!svclc.demo.file)
	{
		Com_Printf("ERROR: couldn't open.\n");
		return;
	}

	svclc.demo.recording = qtrue;
	Q_strncpyz(svclc.demo.demoName, demoName, sizeof(svclc.demo.demoName));

	// don't start saving messages until a non-delta compressed message is received
	svclc.demo.waiting = qtrue;

	// write out the gamestate message
	MSG_Init(&buf, bufData, sizeof(bufData));
	MSG_Bitstream(&buf);

	// NOTE: all server->client messages now acknowledge
	MSG_WriteLong(&buf, svclc.reliableSequence);

	MSG_WriteByte(&buf, svc_gamestate);
	MSG_WriteLong(&buf, svclc.serverCommandSequence);

	// configstrings
	for (i = 0; i < MAX_CONFIGSTRINGS; i++)
	{
		if (!svcl.gameState.stringOffsets[i])
		{
			continue;
		}
		s = svcl.gameState.stringData + svcl.gameState.stringOffsets[i];
		MSG_WriteByte(&buf, svc_configstring);
		MSG_WriteShort(&buf, i);
		MSG_WriteBigString(&buf, s);
	}

	// baselines
	Com_Memset(&nullstate, 0, sizeof(nullstate));
	Com_Memset(&nullstateShared, 0, sizeof(nullstateShared));
	for (i = 0; i < MAX_GENTITIES; i++)
	{
		ent       = &svcl.entityBaselines[i];
		entShared = &svcl.entityBaselinesShared[i];
		if (!ent->number)
		{
			continue;
		}
		MSG_WriteByte(&buf, svc_baseline);
		MSG_WriteDeltaEntity(&buf, &nullstate, ent, qtrue);
		MSG_ETTV_WriteDeltaEntityShared(&buf, &nullstateShared, entShared, qtrue);
	}

	// current states
	for (i = 0; i < MAX_GENTITIES; i++)
	{
		svent = SV_GentityNum(i);

		if (svent->r.linked)
		{
			MSG_WriteByte(&buf, svc_ettv_currentstate);
			MSG_WriteDeltaEntity(&buf, &svcl.entityBaselines[i], &svent->s, qtrue);
			MSG_ETTV_WriteDeltaEntityShared(&buf, &svcl.entityBaselinesShared[i], &svent->r, qtrue);
		}
	}

	MSG_WriteByte(&buf, svc_EOF);

	// finished writing the gamestate stuff

	// write the client num
	MSG_WriteLong(&buf, svclc.clientNum);
	// write the checksum feed
	MSG_WriteLong(&buf, svclc.checksumFeed);

	// finished writing the client packet
	MSG_WriteByte(&buf, svc_EOF);

	// write it to the demo file
	len = LittleLong(svclc.serverMessageSequence - 1);
	(void)FS_Write(&len, 4, svclc.demo.file);

	len = LittleLong(buf.cursize);
	(void)FS_Write(&len, 4, svclc.demo.file);
	(void)FS_Write(buf.data, buf.cursize, svclc.demo.file);

	// the rest of the demo file will be copied from net messages
}

/**
 * @brief SV_CL_StopRecord_f
 */
void SV_CL_StopRecord_f(void)
{
	int len;

	if (!svclc.demo.recording)
	{
		Com_Printf("Not recording a demo.\n");
		return;
	}

	// finish up
	len = -1;
	(void)FS_Write(&len, 4, svclc.demo.file);
	(void)FS_Write(&len, 4, svclc.demo.file);
	FS_FCloseFile(svclc.demo.file);

	svclc.demo.file      = 0;
	svclc.demo.recording = qfalse;
	Com_Printf("Stopped demo.\n");
}

/**
 * @brief Called when a demo finishes
 * If the "nextdemo" cvar is set, that command will be issued
 */
void SV_CL_NextDemo(void)
{
	char v[MAX_STRING_CHARS];

	Q_strncpyz(v, Cvar_VariableString("nextdemo"), sizeof(v));
	v[MAX_STRING_CHARS - 1] = 0;
	Com_Printf("SV_CL_NextDemo: %s\n", v);
	if (!v[0])
	{
		Cvar_SetValue("sv_killserver", 1);
		return;
	}

	Cvar_Set("nextdemo", "");
	Cbuf_AddText(v);
	Cbuf_AddText("\n");
	Cbuf_Execute();
}

/**
 * @brief SV_CL_DemoCleanUp
 */
void SV_CL_DemoCleanUp(void)
{
	if (svclc.demo.file)
	{
		FS_FCloseFile(svclc.demo.file);
		svclc.demo.file = 0;
	}
}

/**
 * @brief SV_CL_DemoCompleted
 */
void SV_CL_DemoCompleted(void)
{
	//if (cl_timedemo && cl_timedemo->integer)
	//{
	//	int time;

	//	time = Sys_Milliseconds() - clc.demo.timeStart;
	//	if (time > 0)
	//	{
	//		Com_FuncPrinf("%i frames, %3.1f seconds: %3.1f fps\n", clc.demo.timeFrames,
	//			time / 1000.0, clc.demo.timeFrames * 1000.0 / time);
	//	}
	//}

	Com_Printf("etltv: demo completed\n");

	SV_CL_Disconnect();
	SV_CL_NextDemo();
}

/*
 * Saved points: the parser's state once a minute, so a jump starts near its
 * target instead of at the start of the recording. They are made while the
 * recording is read, by playing or by jumping, and kept until another one plays.
 */
#define DEMO_POINT_MSEC 60000
#define MAX_DEMO_POINTS 240

typedef struct
{
	int offset;                      ///< in the file, of the next message
	int messageSequence;
	int commandSequence;
	int clientNum;
	int checksumFeed;
	int size;                        ///< of data, in words
	unsigned int *data;              ///< svcl, its runs of zeros taken out
} demoPoint_t;

static struct
{
	char demoName[MAX_QPATH];
	int firstTime;
	int lastTime;
	int scanned;                     ///< bytes of the file that lastTime counts
	demoPoint_t points[MAX_DEMO_POINTS];
} demoPoints;

/**
 * @brief Packs svcl as (zeros, literals, literal words...) until its end
 * @param[out] out NULL to count only
 * @return words written
 */
static int SV_CL_PackState(unsigned int *out)
{
	const unsigned int *in = (const unsigned int *)&svcl;
	const int          count = sizeof(svcl) / sizeof(*in);
	int                i = 0, size = 0;

	while (i < count)
	{
		int zeros = i, start;

		while (i < count && !in[i])
		{
			i++;
		}
		zeros = i - zeros;
		start = i;
		// a lone zero costs less than a new run
		while (i < count && (in[i] || (i + 1 < count && in[i + 1])))
		{
			i++;
		}
		if (out)
		{
			out[size]     = zeros;
			out[size + 1] = i - start;
			Com_Memcpy(&out[size + 2], &in[start], (i - start) * sizeof(*in));
		}
		size += 2 + i - start;
	}
	return size;
}

/**
 * @brief SV_CL_UnpackState
 * @param[in] point
 */
static void SV_CL_UnpackState(const demoPoint_t *point)
{
	unsigned int *out = (unsigned int *)&svcl;
	int          i    = 0;

	Com_Memset(&svcl, 0, sizeof(svcl));
	while (i < point->size)
	{
		out += point->data[i];
		Com_Memcpy(out, &point->data[i + 2], point->data[i + 1] * sizeof(*out));
		out += point->data[i + 1];
		i   += 2 + point->data[i + 1];
	}
}

/**
 * @brief Clears the parsed entities no later snapshot can build on, a demo point needn't keep them
 */
static void SV_CL_ClearOldEntities(void)
{
	int i, first = svcl.parseEntitiesNum;

	for (i = 0; i < PACKET_BACKUP; i++)
	{
		const svclSnapshot_t *snap = &svcl.snapshots[i];

		if (snap->valid && svcl.snap.messageNum - snap->messageNum < PACKET_BACKUP)
		{
			first = MIN(first, snap->parseEntitiesNum);
		}
	}
	for (i = MAX(0, svcl.parseEntitiesNum - SV_CL_PARSE_ENTITIES); i < first; i++)
	{
		Com_Memset(&svcl.parseEntities[i & (SV_CL_PARSE_ENTITIES - 1)], 0, sizeof(entityState_t));
		Com_Memset(&svcl.parseEntitiesShared[i & (SV_CL_PARSE_ENTITIES - 1)], 0, sizeof(entityShared_t));
	}
}

/**
 * @brief Keeps the state after the message just read, if its minute has none yet
 */
static void SV_CL_SaveDemoPoint(void)
{
	demoPoint_t *point;
	int         slot = (svcl.serverTime - demoPoints.firstTime) / DEMO_POINT_MSEC;

	if (!svclc.demo.playing || !svclc.demo.file || !svcls.firstSnap || !demoPoints.demoName[0] || slot < 1 || slot >= MAX_DEMO_POINTS)
	{
		return;
	}
	point = &demoPoints.points[slot];
	if (point->data)
	{
		return;
	}

	SV_CL_ClearOldEntities();
	point->size = SV_CL_PackState(NULL);
	point->data = malloc(point->size * sizeof(*point->data));
	if (!point->data)
	{
		return; // jumps take longer without it
	}
	SV_CL_PackState(point->data);
	point->offset          = FS_FTell(svclc.demo.file);
	point->messageSequence = svclc.serverMessageSequence;
	point->commandSequence = svclc.serverCommandSequence;
	point->clientNum       = svclc.clientNum;
	point->checksumFeed    = svclc.checksumFeed;
	SV_CL_ETPro_SavePoint(point->offset);
	Com_DPrintf("demo point %i: %i KB\n", slot, (int)(point->size * sizeof(*point->data) / 1024));
}

/**
 * @brief Finds the time of the recording's last snapshot, without playing it.
 * Looks only at what was added since the last time
 */
static void SV_CL_FindLastTime(void)
{
	static byte data[MAX_MSGLEN];
	int         offsets[512]; // the last snapshot can be well before the end, if the next map was loading
	int         header[2];
	int         count = 0, i, time = 0;
	int         start = FS_FTell(svclc.demo.file);

	(void)FS_Seek(svclc.demo.file, demoPoints.scanned, FS_SEEK_SET);
	while (FS_Read(header, 8, svclc.demo.file) == 8 && LittleLong(header[1]) > 0)
	{
		offsets[count++ % ARRAY_LEN(offsets)] = FS_FTell(svclc.demo.file) - 4;
		if (FS_Seek(svclc.demo.file, LittleLong(header[1]), FS_SEEK_CUR))
		{
			break;
		}
		demoPoints.scanned = FS_FTell(svclc.demo.file);
	}

	for (i = 1; i <= MIN(count, (int)ARRAY_LEN(offsets)) && !time; i++)
	{
		msg_t msg;
		int   size, cmd;

		(void)FS_Seek(svclc.demo.file, offsets[(count - i) % ARRAY_LEN(offsets)], FS_SEEK_SET);
		if (FS_Read(&size, 4, svclc.demo.file) != 4 || (size = LittleLong(size)) > (int)sizeof(data)
		    || FS_Read(data, size, svclc.demo.file) != size)
		{
			continue; // cut off
		}
		MSG_Init(&msg, data, sizeof(data));
		msg.cursize = size;
		MSG_Bitstream(&msg);
		MSG_ReadLong(&msg);
		while ((cmd = MSG_ReadByte(&msg)) == svc_serverCommand)
		{
			MSG_ReadLong(&msg);
			MSG_ReadString(&msg);
		}
		if (cmd == svc_snapshot)
		{
			time = MSG_ReadLong(&msg);
		}
	}
	(void)FS_Seek(svclc.demo.file, start, FS_SEEK_SET);
	if (time)
	{
		demoPoints.lastTime = time;
	}
}

/**
 * @brief Whole messages were added to the recording that plays
 */
void SV_CL_DemoGrown(void)
{
	if (svclc.demo.playing && svclc.demo.file)
	{
		SV_CL_FindLastTime();
	}
}

/**
 * @brief The recording's first and last server time
 * @param[out] first
 * @param[out] last
 */
void SV_CL_DemoTimes(int *first, int *last)
{
	*first = demoPoints.firstTime;
	*last  = demoPoints.lastTime;
}

/**
 * @brief Puts the viewer's spectator where their camera is: the game takes the
 * sounds, the radar and what is near from there
 * @param[in] origin
 */
void SV_CL_DemoMoveViewer(const vec3_t origin)
{
	playerState_t *ps;

	if (sv.state != SS_GAME || svs.clients[0].state != CS_ACTIVE)
	{
		return;
	}
	ps = SV_GameClientNum(0);
	if (!(ps->pm_flags & PMF_FOLLOW))
	{
		VectorCopy(origin, ps->origin);
		ps->origin[2] -= ps->viewheight;
		VectorClear(ps->velocity);
	}
}

/**
 * @brief While paused: answers the viewer's commands (another player, the
 * scores) with a snapshot of the same moment of the match
 */
void SV_CL_DemoStill(void)
{
	client_t *cl = &svs.clients[0];

	if (!svclc.demo.playing || sv.state != SS_GAME || cl->state != CS_ACTIVE
	    || (cl->stillCommand == cl->lastClientCommand && cl->deltaMessage > 0) // none yet: a jump to the end
	    || cl->netchan.unsentFragments || cl->netchan_start_queue)
	{
		return;
	}
	cl->stillCommand = cl->lastClientCommand;
	VM_Call(gvm, GAME_RUN_FRAME, sv.time);
	SV_SendClientSnapshot(cl);
}

/**
 * @brief SV_CL_DemoEnded
 * @return qtrue once the last snapshot was read
 */
qboolean SV_CL_DemoEnded(void)
{
	return demoPoints.lastTime && svcl.serverTime >= demoPoints.lastTime;
}

/**
 * @brief SV_CL_ReadDemoMessage
 */
void SV_CL_ReadDemoMessage(void)
{
	int   r;
	msg_t buf;
	byte  bufData[MAX_MSGLEN];
	int   s;

	if (!svclc.demo.file)
	{
		SV_CL_DemoCompleted();
		return;
	}

	// get the sequence number
	r = FS_Read(&s, 4, svclc.demo.file);
	if (r != 4)
	{
		SV_CL_DemoCompleted();
		return;
	}

	svclc.serverMessageSequenceLatest = LittleLong(s);

	// init the message
	MSG_Init(&buf, bufData, sizeof(bufData));

	// get the length
	r = FS_Read(&buf.cursize, 4, svclc.demo.file);

	if (r != 4)
	{
		SV_CL_DemoCompleted();
		return;
	}
	buf.cursize = LittleLong(buf.cursize);
	if (buf.cursize == -1)
	{
		SV_CL_DemoCompleted();
		return;
	}

	if (buf.cursize > buf.maxsize)
	{
		Com_Error(ERR_DROP, "demoMsglen > MAX_MSGLEN");
	}

	r = FS_Read(buf.data, buf.cursize, svclc.demo.file);
	if (r != buf.cursize)
	{
		Com_Printf("Demo file was truncated.\n");
		SV_CL_DemoCompleted();
		return;
	}

	svclc.lastPacketTime = svcls.realtime;
	buf.readcount        = 0;
	SV_CL_ParseServerMessage_Ext(&buf, 0);
	SV_CL_SaveDemoPoint();
}

/**
 * @brief SV_CL_FastForward_f
 */
void SV_CL_FastForward_f(void)
{
	int time;

#ifdef DEDICATED
	if (Cmd_Argc() != 2)
	{
		Com_Printf("usage: ff <seconds>\n");
		return;
	}
#else
	if (Cmd_Argc() != 3)
	{
		Com_Printf("usage: tv ff <seconds>\n");
		return;
	}
#endif

	if (!svclc.demo.playing)
	{
		Com_Printf("Must be playing a demo\n");
		return;
	}

	time = Q_atoi(Cmd_Argv(Cmd_Argc() - 1));

	svclc.demo.fastForwardTime = time * 1000 + sv.time;
}

/**
 * @brief Starts a map as a client that joins at a saved point would
 * @param[in] point
 */
static void SV_CL_StartAtPoint(const demoPoint_t *point)
{
	SV_CL_UnpackState(point);
	(void)FS_Seek(svclc.demo.file, point->offset, FS_SEEK_SET);
	svclc.serverMessageSequence     = svclc.serverMessageSequenceLatest = point->messageSequence;
	svclc.serverCommandSequence     = svclc.serverCommandSequenceLatest = point->commandSequence;
	svclc.lastExecutedServerCommand = point->commandSequence;
	svclc.clientNum                 = point->clientNum;
	svclc.checksumFeed              = svclc.checksumFeedLatest = point->checksumFeed;
	svclc.serverIdLatest            = svcl.serverId;

	SV_CL_SystemInfoChanged();
	SV_CL_ConfigstringInfoChanged(CS_SERVERINFO);
	SV_CL_ConfigstringInfoChanged(CS_WOLFINFO);
	FS_ConditionalRestart(svclc.checksumFeed);
	svclc.moveDelta = qfalse;
	SV_CL_DownloadsComplete();
	SV_CL_ETPro_LoadPoint(point->offset);
	Cvar_Set("cl_paused", "0");
	svcls.fixHitch          = qfalse;
	svcls.isGamestateParsed = svcls.isDelayed;
	svcls.firstSnap         = qtrue;
	SV_CL_LinkSnapshotEntities();
}

/**
 * @brief SV_CL_DemoStart
 * @param[in] demo
 * @param[in] time server time to start near, 0 for the start
 */
static void SV_CL_DemoStart(char *demo, int time)
{
	char name[MAX_OSPATH], nextDemo[MAX_OSPATH];
	char *demoFile;
	int  nextDemoNo;

	SV_CL_Disconnect();

	// match sv_fps with demo snaps
	if (sv_fps->integer != DEFAULT_SV_FPS)
	{
		Cvar_Set("sv_fps", DEFAULT_SV_FPS_STR);
	}

	// open the demo file (should be the last arg)
	demoFile = demo;
	Com_sprintf(name, MAX_OSPATH, "tvdemos/%s.%s%d", demoFile, SVCLDEMOEXT, PROTOCOL_VERSION);
	FS_FOpenFileRead(name, &svclc.demo.file, qtrue);

	if (!svclc.demo.file)
	{
		Com_Printf("Couldn't open %s", name);
		return;
	}

	Q_strncpyz(svclc.demo.demoName, demoFile, sizeof(svclc.demo.demoName));

	if (sv_etltv_autoplay->integer)
	{
		if (!Q_strncmp(svclc.demo.demoName, "demo", 4) && strlen(svclc.demo.demoName) == 8)
		{
			nextDemoNo = Q_atoi(svclc.demo.demoName + 4);

			Com_sprintf(nextDemo, MAX_OSPATH, "demo demo%04i", ++nextDemoNo);
			Cvar_Set("nextdemo", nextDemo);
		}
	}

	svcls.state        = CA_CONNECTED;
	svclc.demo.playing = qtrue;
	svclc.demo.pure    = sv_pure->integer != 0;

	Q_strncpyz(svcls.servername, demoFile, sizeof(svcls.servername));

	if (Q_stricmp(demoPoints.demoName, demo))
	{
		int i;

		for (i = 0; i < MAX_DEMO_POINTS; i++)
		{
			free(demoPoints.points[i].data);
		}
		Com_Memset(&demoPoints, 0, sizeof(demoPoints));
		SV_CL_FindLastTime();
	}
	else if (time)
	{
		int slot = MIN((time - demoPoints.firstTime) / DEMO_POINT_MSEC, MAX_DEMO_POINTS - 1);

		while (slot > 0 && !demoPoints.points[slot].data)
		{
			slot--;
		}
		// a point may be a little into its minute
		if (slot > 0)
		{
			SV_CL_StartAtPoint(&demoPoints.points[slot]);
		}
	}

	while (!svcls.firstSnap || !svcl.serverTime)
	{
		SV_CL_ReadDemoMessage();
		if (!svclc.demo.playing) // came to its end
		{
			Com_Error(ERR_DROP, "The recording has no snapshot");
		}
	}

	if (!demoPoints.demoName[0])
	{
		demoPoints.firstTime = svcl.serverTime;
		Q_strncpyz(demoPoints.demoName, demo, sizeof(demoPoints.demoName));
	}

	sv.time = svcl.serverTime;
}

/**
 * @brief SV_CL_PlayDemo_f
 */
void SV_CL_PlayDemo_f(void)
{
#ifdef DEDICATED
	if (Cmd_Argc() != 2)
	{
		Com_Printf("usage: demo <demoname>\n");
		return;
	}
#else
	if (Cmd_Argc() != 3)
	{
		Com_Printf("usage: tv demo <demoname>\n");
		return;
	}
#endif

	if (sv_etltv_delay->integer)
	{
		Com_Printf("sv_etltv_delay must be set to 0 to play demo (current value %d).\n", sv_etltv_delay->integer);
		return;
	}

	SV_CL_DemoStart(Cmd_Argv(Cmd_Argc() - 1), 0);
}

/**
 * @brief Plays on from another moment of the recording
 * @param[in] time server time, kept within the recording
 */
void SV_CL_SeekDemo(int time)
{
	char name[MAX_QPATH];

	if (!svclc.demo.playing)
	{
		return;
	}
	if (demoPoints.lastTime)
	{
		time = MIN(time, demoPoints.lastTime - 1000);
	}
	time = MAX(time, demoPoints.firstTime + 1);

	Q_strncpyz(name, svclc.demo.demoName, sizeof(name));
	SV_CL_DemoStart(name, time);

	svclc.demo.skipping        = qtrue;
	svclc.demo.fastForwardTime = time;
}

/**
 * @brief SV_CL_Skip_f skips the demo forward or backwards
 */
void SV_CL_Skip_f(void)
{
	char *arg;
	int  time;

#ifdef DEDICATED
	if (Cmd_Argc() != 2)
	{
		Com_Printf("usage: skip <seconds>\n");
		return;
	}
#else
	if (Cmd_Argc() != 3)
	{
		Com_Printf("usage: tv skip <seconds>\n");
		return;
	}
#endif

	if (!svclc.demo.playing)
	{
		Com_Printf("Must be playing a demo\n");
		return;
	}

	arg  = Cmd_Argv(Cmd_Argc() - 1);
	time = Q_atoi(arg);

	if (!time)
	{
		Com_Printf("Could not convert time argument '%s' to valid integer\n", arg);
		return;
	}

	SV_CL_SeekDemo(time * 1000 + sv.time);
}

#ifdef DEDICATED

/**
 * @brief SV_CL_CompleteDemoName
 * @param args - unused
 * @param[in] argNum
 */
static void SV_CL_CompleteDemoName(char *args, int argNum)
{
	if (argNum == 2)
	{
		char demoExt[16];

		Com_sprintf(demoExt, sizeof(demoExt), ".%s%d", SVCLDEMOEXT, PROTOCOL_VERSION);
		Field_CompleteFilename("tvdemos", demoExt, qtrue, qtrue);
	}
}

/**
  * @brief SV_CL_DemoInit
  */
void SV_CL_DemoInit(void)
{
	Cmd_AddCommand("record", SV_CL_Record_f);
	Cmd_AddCommand("stoprecord", SV_CL_StopRecord_f);
	Cmd_AddCommand("demo", SV_CL_PlayDemo_f);
	Cmd_AddCommand("ff", SV_CL_FastForward_f);
	Cmd_AddCommand("skip", SV_CL_Skip_f);
	Cmd_SetCommandCompletionFunc("demo", SV_CL_CompleteDemoName);
}

#endif // DEDICATED
