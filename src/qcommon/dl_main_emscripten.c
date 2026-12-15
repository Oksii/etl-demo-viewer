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
 * @file dl_main_emscripten.c
 * @brief HTTP downloads for the browser build, using the Fetch API.
 *
 * Servers redirect downloads to plain web hosts (sv_wwwBaseURL) that send no
 * CORS headers, so requests go through the page's download proxy
 * (Module.etjsDownloadProxy, e.g. "/dl"). The response is written to the
 * virtual filesystem when complete; progress is polled from DL_DownloadLoop.
 */

#include "dl_public.h"
#include "q_shared.h"
#include "qcommon.h"

#include <emscripten.h>

#ifndef __EMSCRIPTEN__
#error "This file is only meant for Emscripten builds"
#endif

enum
{
	ETL_DL_RUNNING = 0,
	ETL_DL_DONE    = 1,
	ETL_DL_FAILED  = 2
};

// *INDENT-OFF*
EM_JS(int, etl_dl_start, (unsigned int id, const char *url, const char *path, const char *referer), {
	const proxy = Module['etjsDownloadProxy'];
	if (!proxy) {
		return 0;
	}
	const address = UTF8ToString(url);
	// some servers leave out http:// (libcurl, on desktop, assumes it)
	const target = address.includes('://') ? address : 'http://' + address;
	const file = UTF8ToString(path);
	const ref = UTF8ToString(referer);
	const state = { done: 0, loaded: 0, total: 0, controller: new AbortController() };
	Module['etjsDownloads'] = Module['etjsDownloads'] || {};
	Module['etjsDownloads'][id] = state;
	const query = 'url=' + encodeURIComponent(target) + (ref ? '&ref=' + encodeURIComponent(ref) : '');
	(async () => {
		const response = await fetch(proxy + '?' + query, { signal: state.controller.signal, cache: 'no-store' });
		if (!response.ok || !response.body) {
			throw new Error('HTTP ' + response.status);
		}
		// same cap as the proxy: a server must not be able to exhaust the page's memory
		const maxBytes = 512 * 1024 * 1024;
		state.total = Number(response.headers.get('Content-Length')) || 0;
		if (state.total > maxBytes) {
			throw new Error('file too large');
		}
		const reader = response.body.getReader();
		const chunks = [];
		for (;;) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			chunks.push(value);
			state.loaded += value.length;
			if (state.loaded > maxBytes) {
				await reader.cancel();
				throw new Error('file too large');
			}
		}
		const data = new Uint8Array(state.loaded);
		let offset = 0;
		for (const chunk of chunks) {
			data.set(chunk, offset);
			offset += chunk.length;
		}
		FS.writeFile(file, data);
		state.done = 1;
	})().catch((error) => {
		err('download failed: ' + target + ': ' + error.message);
		state.done = 2;
	});
	return 1;
});

EM_JS(int, etl_dl_poll, (unsigned int id, double *loaded, double *total), {
	const state = (Module['etjsDownloads'] || {})[id];
	if (!state) {
		return 2;
	}
	HEAPF64[loaded >> 3] = state.loaded;
	HEAPF64[total >> 3] = state.total;
	return state.done;
});

EM_JS(void, etl_dl_release, (unsigned int id, int abort), {
	const downloads = Module['etjsDownloads'] || {};
	const state = downloads[id];
	if (state && abort && !state.done) {
		state.controller.abort();
	}
	delete downloads[id];
});
// *INDENT-ON*

static struct
{
	unsigned int lastId;
	webRequest_t *requests;
} dlState;

static unsigned int DL_NextRequestId(void)
{
	for (;;)
	{
		webRequest_t *request;
		unsigned int id = ++dlState.lastId;

		// 0 is invalid and FILE_DOWNLOAD_ID is reserved
		if (id == 0 || id == FILE_DOWNLOAD_ID)
		{
			continue;
		}

		for (request = dlState.requests; request; request = request->next)
		{
			if (request->id == id)
			{
				break;
			}
		}

		if (!request)
		{
			return id;
		}
	}
}

static void DL_UnlinkRequest(webRequest_t *request)
{
	webRequest_t **lst;

	for (lst = &dlState.requests; *lst; lst = &(*lst)->next)
	{
		if (*lst == request)
		{
			*lst = request->next;
			break;
		}
	}
	request->next = NULL;
}

static void DL_FreeRequest(webRequest_t *request, qboolean abort)
{
	DL_UnlinkRequest(request);
	etl_dl_release(request->id, abort);
	Com_Dealloc(request);
}

/**
 * @brief Start downloading remoteName into the OS path localName
 * @return request id, 0 on failure
 */
unsigned int DL_BeginDownload(const char *localName, const char *remoteName, void *userData, webCallbackFunc_t complete, webProgressCallbackFunc_t progress)
{
	webRequest_t *request;
	char         referer[MAX_STRING_CHARS];

	if (!localName || !remoteName || !*localName || !*remoteName)
	{
		return 0;
	}

	if (FS_CreatePath(localName))
	{
		Com_Printf(S_COLOR_RED "DL_BeginDownload: failed to create path for '%s'\n", localName);
		return 0;
	}

	request = Com_Allocate(sizeof(webRequest_t));
	if (!request)
	{
		Com_Error(ERR_FATAL, "DL_BeginDownload: cannot allocate memory for the request\n");
		return 0;
	}
	Com_Memset(request, 0, sizeof(webRequest_t));

	request->id           = DL_NextRequestId();
	request->userData     = userData;
	request->complete_clb = complete;
	request->progress_clb = progress;
	Q_strncpyz(request->url, remoteName, ARRAY_LEN(request->url));
	Q_strncpyz(request->data.name, localName, ARRAY_LEN(request->data.name));

	Com_sprintf(referer, sizeof(referer), "et://%s", Cvar_VariableString("cl_currentServerIP"));

	if (!etl_dl_start(request->id, request->url, request->data.name, referer))
	{
		Com_Printf(S_COLOR_YELLOW "DL_BeginDownload: no download proxy configured\n");
		Com_Dealloc(request);
		return 0;
	}

	request->next     = dlState.requests;
	dlState.requests  = request;

	Com_DPrintf("DL_BeginDownload: '%s' -> '%s'\n", remoteName, localName);
	return request->id;
}

/**
 * @brief Generic web requests (uploads, API calls) are not supported in the browser yet
 */
unsigned int Web_CreateRequest(const char *url, const char *authToken, webUploadData_t *upload, void *userData, webCallbackFunc_t complete, webProgressCallbackFunc_t progress)
{
	return 0;
}

/**
 * @brief Report progress and completion of running downloads. Called every frame.
 */
void DL_DownloadLoop(void)
{
	webRequest_t *request = dlState.requests;

	while (request)
	{
		webRequest_t *next = request->next;
		double       loaded = 0, total = 0;
		int          status = etl_dl_poll(request->id, &loaded, &total);

		if (request->progress_clb)
		{
			request->progress_clb(request, loaded, total);
		}

		if (status != ETL_DL_RUNNING)
		{
			// unlink first: the callback may start the next download
			DL_UnlinkRequest(request);
			request->httpCode = status == ETL_DL_DONE ? 200 : 0;
			if (request->complete_clb)
			{
				request->complete_clb(request, status == ETL_DL_DONE ? REQUEST_OK : REQUEST_NOK);
			}
			DL_FreeRequest(request, qfalse);
			// the callback may have changed the list
			request = dlState.requests;
			continue;
		}

		request = next;
	}
}

/**
 * @brief Abort all running downloads
 */
void DL_AbortAll(qboolean block, qboolean allowContinue)
{
	while (dlState.requests)
	{
		webRequest_t *request = dlState.requests;

		request->abort = qtrue;
		if (request->complete_clb)
		{
			request->complete_clb(request, REQUEST_ABORT);
		}
		DL_FreeRequest(request, qtrue);
	}
}

void DL_Shutdown(void)
{
	DL_AbortAll(qtrue, qfalse);
}
