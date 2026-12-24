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
 * @file sys_main.c
 */

#ifdef LEGACY_DUMP_MEMLEAKS
#define _CRTDBG_MAP_ALLOC
#endif

#include <signal.h>
#include <stdlib.h>
#if defined(LEGACY_DUMP_MEMLEAKS)
#include <crtdbg.h>
#endif
#include <limits.h>
#include <sys/types.h>
#include <stdarg.h>
#include <stdio.h>
#include <sys/stat.h>
#include <string.h>
#include <ctype.h>
#include <errno.h>

#include "sys_local.h"
#include "sys_loadlib.h"

#include "../qcommon/q_shared.h"
#include "../qcommon/qcommon.h"

#ifdef _WIN32
#include <windows.h>
#include "sys_win32.h"
#include "sys_win32_dpi.h"
#endif

#ifdef __APPLE__
#include <CoreFoundation/CoreFoundation.h>
#endif

#ifdef __ANDROID__
#include <jni.h>
qboolean call_copyIntoAPPDirectory(JNIEnv *env, jobject javaObject, const char *filename)
{
	// Find the class of the Java object
	jclass javaClass = (*env)->GetObjectClass(env, javaObject);
	if (!javaClass)
	{
		SDL_LogError(SDL_LOG_CATEGORY_ERROR, "Failed to find Java class.\n");
		return qfalse;
	}

	// Get the method ID for the "copyIntoAPPDirectory" method
	jmethodID methodID = (*env)->GetMethodID(env, javaClass, "copyIntoAPPDirectory", "(Ljava/lang/String;)Z");
	if (!methodID)
	{
		SDL_LogError(SDL_LOG_CATEGORY_ERROR, "Failed to find method copyIntoAPPDirectory.\n");
		return qfalse;
	}

	// Convert the C string filename to a Java string
	jstring javaFilename = (*env)->NewStringUTF(env, filename);
	if (!javaFilename)
	{
		SDL_LogError(SDL_LOG_CATEGORY_ERROR, "Failed to create Java string.\n");
		return qfalse;
	}

	// Call the Java method
	jboolean result = (*env)->CallBooleanMethod(env, javaObject, methodID, javaFilename);

	// Clean up local references
	(*env)->DeleteLocalRef(env, javaFilename);

	return result == JNI_TRUE;
}

qboolean invoke_copy_into_app_directory(const char *filename)
{
	JNIEnv *env = (JNIEnv *) SDL_AndroidGetJNIEnv();

	// Find the Java class containing the copyIntoAPPDirectory method
	jclass javaClass = (*env)->FindClass(env, "com/etlegacy/app/CopyToInternal"); // Replace with your actual Java class name
	if (!javaClass)
	{
		SDL_LogError(SDL_LOG_CATEGORY_ERROR, "Failed to find Java class.\n");
		return qfalse;
	}

	// Get the constructor for the Java class
	jmethodID constructor = (*env)->GetMethodID(env, javaClass, "<init>", "(Landroid/content/Context;)V");
	if (!constructor)
	{
		SDL_LogError(SDL_LOG_CATEGORY_ERROR, "Failed to find constructor.\n");
		return qfalse;
	}

	// Get the application context (replace with a valid Context jobject)
	jobject appContext = SDL_AndroidGetActivity(); // You need to pass a valid Android context object here

	// Create an instance of the Java class
	jobject javaObject = (*env)->NewObject(env, javaClass, constructor, appContext);
	if (!javaObject)
	{
		SDL_LogError(SDL_LOG_CATEGORY_ERROR, "Failed to create Java object.\n");
		return qfalse;
	}

	// Call the copyIntoAPPDirectory method
	qboolean result = call_copyIntoAPPDirectory(env, javaObject, filename);

	// Clean up local references
	(*env)->DeleteLocalRef(env, javaObject);
	(*env)->DeleteLocalRef(env, javaClass);

	return result;
}

// Android must exit out of the main call..
#define MAIN_MUST_RETURN
#endif

#ifdef MAIN_MUST_RETURN
#include <setjmp.h>
jmp_buf exit_game;
#endif

char *GlobalGameTitle = CLIENT_WINDOW_TITLE;

static char binaryPath[MAX_OSPATH]  = { 0 };
static char installPath[MAX_OSPATH] = { 0 };

/**
 * @brief Sys_SetBinaryPath
 * @param[in] path
 */
void Sys_SetBinaryPath(const char *path)
{
	Q_strncpyz(binaryPath, path, sizeof(binaryPath));
}

/**
 * @brief Sys_BinaryPath
 * @return
 */
char *Sys_BinaryPath(void)
{
	return binaryPath;
}

/**
 * @brief Sys_SetDefaultInstallPath
 * @param[in] path
 */
void Sys_SetDefaultInstallPath(const char *path)
{
	Q_strncpyz(installPath, path, sizeof(installPath));
}

/**
 * @brief Sys_DefaultInstallPath
 * @return
 */
char *Sys_DefaultInstallPath(void)
{
	if (*installPath)
	{
		return installPath;
	}
	else
	{
		return Sys_Cwd();
	}
}

/**
 * @brief Sys_In_Restart_f
 */
void Sys_In_Restart_f(void)
{
	IN_Restart();
}

#ifndef USE_WINDOWS_CONSOLE
/**
 * @brief Handle new console input
 */
char *Sys_ConsoleInput(void)
{
	return CON_Input();
}
#endif

#ifdef ETL_CLIENT
dialogResult_t Sys_SDLDialog(dialogType_t type, const char *message, const char *title)
{
	int                      buttonId;
	SDL_MessageBoxButtonData buttons[2];
	SDL_MessageBoxData       data;
	data.window      = NULL;
	data.colorScheme = NULL;
	data.buttons     = buttons;
	data.message     = message;
	data.title       = title;

	switch (type)
	{
	default:
	case DT_INFO:
		buttons[0].flags    = SDL_MESSAGEBOX_BUTTON_RETURNKEY_DEFAULT;
		buttons[0].buttonid = DR_OK;
		buttons[0].text     = _("Ok");
		data.numbuttons     = 1;
		data.flags          = SDL_MESSAGEBOX_INFORMATION;
		break;
	case DT_WARNING:
		buttons[0].flags    = SDL_MESSAGEBOX_BUTTON_RETURNKEY_DEFAULT;
		buttons[0].buttonid = DR_OK;
		buttons[0].text     = _("Ok");
		data.numbuttons     = 1;
		data.flags          = SDL_MESSAGEBOX_WARNING;
		break;
	case DT_ERROR:
		buttons[0].flags    = SDL_MESSAGEBOX_BUTTON_RETURNKEY_DEFAULT;
		buttons[0].buttonid = DR_OK;
		buttons[0].text     = _("Ok");
		data.numbuttons     = 1;
		data.flags          = SDL_MESSAGEBOX_ERROR;
		break;
	case DT_YES_NO:
		buttons[0].flags    = 0;
		buttons[0].buttonid = DR_NO;
		buttons[0].text     = _("No");
		buttons[1].flags    = SDL_MESSAGEBOX_BUTTON_RETURNKEY_DEFAULT;
		buttons[1].buttonid = DR_YES;
		buttons[1].text     = _("Yes");
		data.numbuttons     = 2;
		data.flags          = SDL_MESSAGEBOX_INFORMATION;
		break;
	case DT_OK_CANCEL:
		buttons[0].flags    = SDL_MESSAGEBOX_BUTTON_ESCAPEKEY_DEFAULT;
		buttons[0].buttonid = DR_CANCEL;
		buttons[0].text     = _("Cancel");
		buttons[1].flags    = SDL_MESSAGEBOX_BUTTON_RETURNKEY_DEFAULT;
		buttons[1].buttonid = DR_OK;
		buttons[1].text     = _("Ok");
		data.numbuttons     = 2;
		data.flags          = SDL_MESSAGEBOX_WARNING;
		break;
	}

	if (SDL_ShowMessageBox(&data, &buttonId) < 0)
	{
		Com_Printf(S_COLOR_RED "error displaying message box\n");
		return DR_ERROR;
	}

	if (buttonId == -1)
	{
		Com_Printf(S_COLOR_RED "no selection\n");
		return DR_CANCEL;
	}

	return buttonId;
}
#endif

/**
 * @brief Writes pid to profile or to the homepath root if running a server
 * @return qtrue  if pid file successfully created
 *         otherwise qfalse if it wasn't possible to create a new pid file
 */
qboolean Sys_WritePIDFile(void)
{
	fileHandle_t f;

	// First, check if the pid file is already there
	if (FS_FileInPathExists(com_pidfile->string))
	{
		// TODO: check if we are hijacking live pid file
		/*
		FS_FOpenFileRead(com_pidfile->string, &f, qtrue);

		if(Sys_PIDIsRunning(pid))
		{
		    Com_Printf("WARNING: another instance of ET:L is using this path!\n");
		    return qfalse;
		}
		*/
		if (FS_Delete(com_pidfile->string) == 0) // stale pid from previous run
		{
			Com_Printf("WARNING: unable to delete old PID file!\n");
		}
	}

	f = FS_FOpenFileWrite(com_pidfile->string);
	if (f < 0)
	{
		Com_Printf("WARNING: can't write PID file!\n");
		return qfalse;
	}
	else
	{
		Com_Printf("Creating PID file '%s'\n", com_pidfile->string);
	}

	FS_Printf(f, "%d", com_pid->integer);

	FS_FCloseFile(f);

	// track profile changes
	Com_TrackProfile(com_pidfile->string);

	return qtrue;
}

/**
 * @brief Single exit point (regular exit or in case of error)
 * @param[in] exitCode
 */
NORETURN_MSVC static _attribute((noreturn)) void Sys_Exit(int exitCode)
{
	CON_Shutdown();

#ifndef DEDICATED
	SDL_Quit();
#endif

	// fail safe: delete PID file on abnormal exit
	// FIXME: normal exit pid deletion is done in Com_Shutdown
	//        why do we have 2 locations for this job?
	//        ... is this Com or Sys code?
	if (exitCode > 0)
	{
		// Normal exit
		// com_pidfile does not yet exist on early exit
		if (Cvar_VariableString("com_pidfile")[0] != '\0')
		{
			if (FS_FileExists(Cvar_VariableString("com_pidfile")))
			{
				// FIXME: delete even when outside of homepath
				if (Sys_Remove(va("%s%c%s%c%s", Cvar_VariableString("fs_homepath"),
				                  PATH_SEP, Cvar_VariableString("fs_game"),
				                  PATH_SEP, Cvar_VariableString("com_pidfile"))) != 0)
				{
					// This is thrown when game game crashes before PID file is created
					// f.e. when pak files are missing
					// FIXME: try to create PID file earlier
					Com_Printf("Sys_Exit warning - can't delete PID file %s%c%s%c%s\n", Cvar_VariableString("fs_homepath"),
					           PATH_SEP, Cvar_VariableString("fs_game"),
					           PATH_SEP, Cvar_VariableString("com_pidfile"));
				}
				else
				{
					Com_Printf("PID file removed.\n");
				}
			}
			else
			{
				Com_Printf("Sys_Exit warning - PID file doesn't exist %s%c%s%c%s\n", Cvar_VariableString("fs_homepath"),
				           PATH_SEP, Cvar_VariableString("fs_game"),
				           PATH_SEP, Cvar_VariableString("com_pidfile"));
			}
		}
		else
		{
			Com_Printf("Sys_Exit warning no PID file found to remove\n");
		}
	}

	NET_Shutdown();

#ifdef MAIN_MUST_RETURN
	longjmp(exit_game, exitCode);
#else
	Sys_PlatformExit(exitCode);
#endif
}


/**
 * @brief Sys_Quit
 */
void Sys_Quit(void)
{
#ifdef USE_WINDOWS_CONSOLE
	Sys_DestroyConsole();
#endif
	Sys_Exit(0);
}

#ifdef USE_WINDOWS_CONSOLE
extern void Sys_ClearViewlog_f(void);
#endif

/**
 * @brief Sys_Init
 */
void Sys_Init(void)
{
	Cmd_AddCommand("in_restart", Sys_In_Restart_f, "Restarts input system.");
#ifdef USE_WINDOWS_CONSOLE
	Cmd_AddCommand("clearviewlog", Sys_ClearViewlog_f, "Clears view log.");
#endif

	Cvar_Set("arch", OS_STRING " " ARCH_STRING);
	Cvar_Set("username", Sys_GetCurrentUser());
}

/**
 * @brief Transform Q3 colour codes to ANSI escape sequences
 * @param[in] msg
 */
void Sys_AnsiColorPrint(const char *msg)
{
	static char buffer[MAX_PRINT_MSG];
	int         i, j, _found, length = 0;

	// colors hash from http://wolfwiki.anime.net/index.php/Color_Codes
	static int etAnsiHash[][6] =
	{
		// here should be black, but it's invisible in terminal
		// so you see dark grey here. like in 9 color
		{ 1,  30, 0,   '0', 'p',  'P'  },
		{ 1,  31, 0,   '1', 'q',  'Q'  },
		{ 1,  32, 0,   '2', 'r',  'R'  },
		{ 1,  33, 0,   '3', 's',  'S'  },
		{ 1,  34, 0,   '4', 't',  'T'  },
		{ 1,  36, 0,   '5', 'u',  'U'  },
		{ 1,  35, 0,   '6', 'v',  'V'  },
		{ 1,  37, 0,   '7', 'w',  'W'  },

		{ 38, 5,  208, '8', 'x',  'X'  },
		{ 1,  30, 0,   '9', 'y',  'Y'  },
		{ 0,  37, 0,   'z', 'Z',  ':'  }, // the same
		{ 0,  37, 0,   '[', '{',  ';'  }, // --------
		{ 0,  32, 0,   '<', '\\', '|'  },
		{ 0,  33, 0,   '=', ']',  '}'  },
		{ 0,  34, 0,   '>', '~',  '^'  },
		{ 0,  31, 0,   '?', '_',  0    },
		{ 38, 5,  94,  '@', '`',  0    },

		{ 38, 5,  214, 'a', 'A',  '!'  },
		{ 38, 5,  30,  'b', 'B',  '"'  },
		{ 38, 5,  90,  'c', 'C',  '#'  },
		{ 38, 5,  33,  'd', 'D',  '$'  },
		{ 38, 5,  93,  'e', 'E',  '%'  },
		{ 38, 5,  38,  'f', 'F',  '&'  },
		{ 38, 5,  194, 'g', 'G',  '\'' },
		{ 38, 5,  29,  'h', 'H',  '('  },

		{ 38, 5,  197, 'i', 'I',  ')'  },
		{ 38, 5,  124, 'j', 'J',  '*'  },
		{ 38, 5,  130, 'k', 'K',  '+'  },
		{ 38, 5,  179, 'l', 'L',  ','  },
		{ 38, 5,  143, 'm', 'M',  '-'  },
		{ 38, 5,  229, 'n', 'N',  '.'  },
		{ 38, 5,  228, 'o', 'O',  '/'  }
	};

	while (*msg)
	{
		if (Q_IsColorString(msg) || *msg == '\n' || *msg == '\\')
		{
			// First empty the buffer
			if (length > 0)
			{
				buffer[length] = '\0';
				fputs(buffer, stderr);
				length = 0;
			}

			if (*msg == '\n')
			{
				// Issue a reset and then the newline
				fputs("\033[0m\n", stderr);
				msg++;
			}
			else if (*msg == '\\')
			{
				fputs("\033[0m\\", stderr);
				msg++;
			}
			else if (*(msg + 1) == '7' && (*(msg + 2) == '"' || *(msg + 2) == '\'' || *(msg + 2) == '\0'))
			{
				fputs("\033[0m", stderr);
				msg += 2;
			}
			else
			{
				// Print the color code
				_found = 0;
				for (i = 0; i < 32; i++)
				{
					if (_found)
					{
						break;
					}

					for (j = 3; j < 6; j++)
					{
						if (etAnsiHash[i][j] == 0)
						{
							break;
						}

						if (*(msg + 1) == etAnsiHash[i][j])
						{
							if (etAnsiHash[i][2] == 0)
							{
								Com_sprintf(buffer, sizeof(buffer), "\033[%d;%dm",
								            etAnsiHash[i][0], etAnsiHash[i][1]);
								_found = 1;
								break;
							}
							else
							{
								Com_sprintf(buffer, sizeof(buffer), "\033[%d;%d;%dm",
								            etAnsiHash[i][0], etAnsiHash[i][1], etAnsiHash[i][2]);
								_found = 1;
								break;
							}
						}
					}
				}

				fputs(buffer, stderr);
				msg += 2;
			}
		}
		else
		{
			if (length >= MAX_PRINT_MSG - 1)
			{
				break;
			}

			buffer[length] = *msg;
			length++;
			msg++;
		}
	}

	// Empty anything still left in the buffer
	if (length > 0)
	{
		buffer[length] = '\0';
		fputs(buffer, stderr);
	}
}

/**
 * @brief Sys_Print
 * @param msg
 */
void Sys_Print(const char *msg)
{
#ifdef USE_WINDOWS_CONSOLE
	Conbuf_AppendText(msg);
#else
	CON_LogWrite(msg);
	CON_Print(msg);
#endif

#if defined(ETLEGACY_DEBUG) && defined(_WIN32)
	OutputDebugString(msg);
#endif
}

/**
 * @brief Sys_Error
 * @param[in] error
 */
void Sys_Error(const char *error, ...)
{
	va_list argptr;
	char    string[1024];
#ifdef USE_WINDOWS_CONSOLE
	MSG msg;
#endif

	va_start(argptr, error);
	Q_vsnprintf(string, sizeof(string), error, argptr);
	va_end(argptr);

#ifdef USE_WINDOWS_CONSOLE
	Conbuf_AppendText(string);
	Conbuf_AppendText("\n");

	Sys_SetErrorText(string);
	Sys_ShowConsoleWindow(1, qtrue);

	IN_Shutdown();

	// wait for the user to quit
	while (1)
	{
		if (!GetMessage(&msg, NULL, 0, 0))
		{
			Com_Quit_f();
		}

		TranslateMessage(&msg);
		DispatchMessage(&msg);
	}
#endif

	Sys_ErrorDialog(string);

	Sys_Exit(3);
}

/**
 * @brief Sys_FileTime
 * @param[in] path
 * @return -1 if not present
 */
int Sys_FileTime(char *path)
{
	struct stat buf;

	if (stat(path, &buf) == -1)
	{
		return -1;
	}

	return buf.st_mtime;
}

/**
 * @brief Sys_UnloadDll
 * @param[in] dllHandle
 */
void Sys_UnloadDll(void *dllHandle)
{
	if (!dllHandle)
	{
		Com_Printf("Sys_UnloadDll(NULL)\n");
		return;
	}

	Sys_UnloadLibrary(dllHandle);
}

/**
 * @brief First try to load library name from system library path,
 * from executable path, then fs_basepath.
 * @param[in] name
 * @param[in] useSystemLib
 * @return
 */
void *Sys_LoadDll(const char *name, qboolean useSystemLib)
{
	void *dllhandle;

	// Don't load any DLLs that end with the pk3 extension or try to traverse directories
	if (!Sys_DllExtension(name))
	{
		Com_Printf("Refusing to attempt to load library \"%s\": Extension not allowed\n", name);
		return NULL;
	}

	if (useSystemLib)
	{
		Com_Printf("Trying to load \"%s\"...\n", name);
	}

	if (!useSystemLib || !(dllhandle = Sys_LoadLibrary(name)))
	{
		const char *topDir;
		char       libPath[MAX_OSPATH];

		topDir = Sys_BinaryPath();

		if (!*topDir)
		{
			topDir = ".";
		}

		Com_Printf("Trying to load \"%s\" from \"%s\"...\n", name, topDir);
		Com_sprintf(libPath, sizeof(libPath), "%s%c%s", topDir, PATH_SEP, name);

		if (!(dllhandle = Sys_LoadLibrary(libPath)))
		{
			const char *basePath;

			basePath = Cvar_VariableString("fs_basepath");

			if (!basePath || !*basePath)
			{
				basePath = ".";
			}

			if (FS_FilenameCompare(topDir, basePath))
			{
				Com_Printf("Trying to load \"%s\" from \"%s\"...\n", name, basePath);
				Com_sprintf(libPath, sizeof(libPath), "%s%c%s", basePath, PATH_SEP, name);
				dllhandle = Sys_LoadLibrary(libPath);
			}

			if (!dllhandle)
			{
				Com_Printf("Loading \"%s\" failed\n", name);
			}
		}
	}

	return dllhandle;
}

/**
 * @brief Used by Sys_LoadGameDll to get handle on a mod library
 *
 * @param[in] base
 * @param[in] gamedir
 * @param[in] fname
 *
 * @return Handle to a mod library
 */
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
/*
 * Emscripten never unloads a library: dlclose() keeps it, and dlopen() of the
 * same file returns the old instance with whatever state it had. The desktop
 * game reloads cgame/ui with fresh memory on every map change and vid_restart,
 * and the mods rely on that (stale cgame state broke animations after a
 * vid_restart). So remember each library's memory as it was right after its
 * first load, and put it back whenever the library is "loaded" again.
 *
 * The loader allocates a library's memory (data + bss) with getMemory();
 * we wrap it to learn where. Only the bytes up to the last non-zero byte are
 * kept (bss is zero).
 */
EM_JS(void, Sys_EmscriptenBeforeLoad, (void), {
	if (!Module.etjsLibraries)
	{
		Module.etjsLibraries = {};
		var original         = getMemory;
		getMemory            = function(size) {
			var ptr = original(size);
			if (!Module.etjsLastAlloc || size > Module.etjsLastAlloc.size)
			{
				Module.etjsLastAlloc = { ptr: ptr, size: size };
			}
			return ptr;
		};
	}
	Module.etjsLastAlloc = null;
});

EM_JS(void, Sys_EmscriptenAfterLoad, (const char *path), {
	var name    = UTF8ToString(path);
	var library = Module.etjsLibraries[name];
	var alloc   = Module.etjsLastAlloc;

	Module.etjsLastAlloc = null;
	if (alloc && !library)
	{
		var bytes = HEAPU8.subarray(alloc.ptr, alloc.ptr + alloc.size);
		var end   = bytes.length;

		while (end > 0 && bytes[end - 1] === 0)
		{
			end--;
		}
		Module.etjsLibraries[name] = { ptr: alloc.ptr, size: alloc.size, image: bytes.slice(0, end) };
	}
	else if (library && !alloc)
	{
		HEAPU8.set(library.image, library.ptr);
		HEAPU8.fill(0, library.ptr + library.image.length, library.ptr + library.size);
	}
});

/**
 * @brief dlopen() for the browser: gives every load fresh library memory.
 */
void *Sys_EmscriptenLoadLibrary(const char *path)
{
	void *handle;

	Sys_EmscriptenBeforeLoad();
	handle = dlopen(path, RTLD_NOW);
	if (handle)
	{
		Sys_EmscriptenAfterLoad(path);
	}
	return handle;
}
#endif

static void *Sys_TryLibraryLoad(const char *base, const char *gamedir, const char *fname)
{
	void *libHandle;
	char *fn;

#ifdef __APPLE__
	Com_Printf("Sys_LoadDll -> Sys_TryLibraryLoad(%s, %s, %s)... \n", base, gamedir, fname);
	libHandle = NULL;

	// Incoming is (for example) "cgame_mac"
	// What we may actually have is:
	// 1) A zipped .bundle package
	// 2) A .dylib without an extension
	// 3) A .dylib with an extension we need to append.
	//
	// In older versions of OS X (pre 10.5), dylibs could not be unloaded allowing the host process to reclaim that address space.
	// This is why .bundles were used instead. When W:ET originally shipped, it used used .bundle packages for the VM libraries,
	// but to make them single files, it zipped that .bundle package and had no extension at all (ie just "cgame_mac"). But now
	// that dylibs can be unloaded, there's no practical difference between the two (for W:ET's purposes), so using a single file
	// dylib is simpler. That's why we now support a dylib with some backward compatibility to allow .bundles.

	// 1: The zipped .bundle package
	{
		Com_Printf("-- Trying zipped .bundle... ");
		fn = FS_BuildOSPath(base, gamedir, fname);
		if (FS_Unzip(fn, qtrue))
		{
			char buffer[MAX_OSPATH];
			Com_sprintf(buffer, sizeof(buffer), "%s.bundle/Contents/MacOS/%s", fname, fname);
			fn = FS_BuildOSPath(Cvar_VariableString("fs_homepath"), gamedir, buffer);

			libHandle = Sys_LoadLibrary(fn);
			if (!libHandle)
			{
				Com_Printf("failed: %s\n", Sys_LibraryError());
			}
			else
			{
				Com_Printf("succeeded\n");
			}
		}
		else
		{
			Com_Printf("failed (not a valid zip)\n");
		}
	}

	// 2: The dylib without an extension
	if (!libHandle)
	{
		fn = FS_BuildOSPath(base, gamedir, fname);

		Com_Printf("-- Trying extension-less dylib... ");
		libHandle = Sys_LoadLibrary(fn);
		if (!libHandle)
		{
			Com_Printf("failed: %s\n", Sys_LibraryError());
		}
		else
		{
			Com_Printf("succeeded\n");
		}
	}

	// 3: The dylib with an extension
	if (!libHandle)
	{
		char buffer[MAX_OSPATH];
		Com_sprintf(buffer, sizeof(buffer), "%s.dylib", fname);
		fn = FS_BuildOSPath(base, gamedir, buffer);

		Com_Printf("-- Trying dylib with extension... ");
		libHandle = Sys_LoadLibrary(fn);
		if (!libHandle)
		{
			Com_Printf("failed: %s\n", Sys_LibraryError());
		}
		else
		{
			Com_Printf("succeeded\n");
		}
	}

#else // __APPLE__

	fn = FS_BuildOSPath(base, gamedir, fname);
	Com_Printf("Sys_LoadDll(%s)... ", fn);

#ifndef __ANDROID__
	libHandle = Sys_LoadLibrary(fn);
#else
	char fnhomepath[MAX_OSPATH] = { 0 };

	Q_strncpyz(fnhomepath, Sys_CdToExtStorage(), sizeof(fnhomepath));
	Q_strcat(fnhomepath, sizeof(fnhomepath), "/Documents/etlegacy/");
	Q_strcat(fnhomepath, sizeof(fnhomepath), gamedir);
	Q_strcat(fnhomepath, sizeof(fnhomepath), "/");
	Q_strcat(fnhomepath, sizeof(fnhomepath), fname);

	if (invoke_copy_into_app_directory(fnhomepath))
	{
		char path[MAX_OSPATH] = { 0 };
		Q_strncpyz(path, SDL_AndroidGetInternalStoragePath(), sizeof(path));
		Q_strcat(path, sizeof(path), "/");
		Q_strcat(path, sizeof(path), fname);
		libHandle = Sys_LoadLibrary(path);
	}
#endif

	if (!libHandle)
	{
		Com_Printf("failed: %s\n", Sys_LibraryError());
		return NULL;
	}

	Com_Printf("succeeded\n");

#endif // __APPLE__

	return libHandle;
}

/**
 * @brief Loads a mod library.
 * #1 look in fs_homepath
 * #2 look in fs_basepath
 * #3 try to revert to the default mod library
 *
 * @param[in] name
 * @param[in] extract
 * @param entryPoint
 * @param systemcalls
 *
 * @return libHandle or NULL
 */
void *Sys_LoadGameDll(const char *name, qboolean extract,
                      VM_EntryPoint_t *entryPoint,
                      intptr_t (*systemcalls)(intptr_t, ...))
{
	void *libHandle;
	void (*dllEntry)(intptr_t (*syscallptr)(intptr_t, ...));
	char fname[MAX_OSPATH];
	char *basepath;
	char *homepath;
	char *gamedir;

	etl_assert(name);

	Com_sprintf(fname, sizeof(fname), Sys_GetDLLName("%s"), name);

	// TODO: use fs_searchpaths from files.c
	basepath = Cvar_VariableString("fs_basepath");
	homepath = Cvar_VariableString("fs_homepath");
	gamedir  = Cvar_VariableString("fs_game");

	// STORY TIME
	//
	//When doing an debug build just load the mod lib from the basepath as that will have the debug pointers
	//
	// Now the code always just unpacks new libraries from the packs on release builds.
	// So the libraryfiles in the homepath are always refreshed with latest from the packs.
	// This fixes many issues with clients loading old libraries from the mod paths.
	//
	// The way it used to work is described under (or in debug mode)..
	//
	// if the server is pure, extract the dlls from the mod_bin.pk3 so
	// that they can be referenced
	//
	// If the server is not pure, then the
	// lib must either already be in the homepath, or in the basepath,
	// without being in a pak. For a pure server, it always grabs the lib
	// from within a pak. This means there must be two copies of the lib!
	//
	// So now, if connecting to an impure server, and the lib was not
	// loaded from homepath or the basepath, let's pull it out of the pak.
	// This means we only *need* the copy that's in the pak, and will use
	// it if another copy isn't found first.
#ifdef ETLEGACY_DEBUG
#define SEARCHPATH1 basepath
#define SEARCHPATH2 homepath
#define LIB_DO_UNPACK Cvar_VariableIntegerValue("sv_pure")
#else
#define LIB_DO_UNPACK qtrue
#define SEARCHPATH1 homepath
#define SEARCHPATH2 basepath
#endif

#ifdef __EMSCRIPTEN__
	// Browser builds only load the WebAssembly mod libraries shipped with the
	// client in fs_basepath. Code is never extracted from downloaded pk3 files
	// (they contain native binaries, and must not inject code into the page).
	extract = qfalse;
#undef SEARCHPATH1
#undef SEARCHPATH2
#define SEARCHPATH1 basepath
#define SEARCHPATH2 NULL
	(void)homepath;
	{
		char pakName[MAX_QPATH];
		char moduleDir[MAX_QPATH];

		// a pure server checks which pak the module came from
		if (!FS_ReferenceBrowserModulePak(name, pakName, sizeof(pakName), moduleDir, sizeof(moduleDir)))
		{
			// tell the page, so its server list can remember (see CL_CheckBrowserCompatible).
			// The page knows which server this is.
			EM_ASM({
				if (Module.etjsOnIncompatible)
				{
					Module.etjsOnIncompatible('', UTF8ToString($0));
				}
			}, va("%s/%s", gamedir[0] ? gamedir : DEFAULT_MODGAME, pakName));
			Com_Error(ERR_DROP, "This server runs %s (%s.pk3), which can't be played in the browser yet.\n\n"
			                    "Browser play supports unmodified ET: Legacy servers of the versions etjs ships.", gamedir[0] ? gamedir : DEFAULT_MODGAME, pakName);
			return NULL;
		}
		// game code built for an older ET: Legacy version
		if (moduleDir[0])
		{
			char versioned[MAX_OSPATH];

			Com_sprintf(versioned, sizeof(versioned), "%s/%s", moduleDir, fname);
			Q_strncpyz(fname, versioned, sizeof(fname));
			Com_Printf("Sys_LoadGameDll: using game code for %s\n", moduleDir);
		}
	}
#endif

#ifndef DEDICATED
	if (LIB_DO_UNPACK && extract)
	{
		if (!FS_CL_ExtractFromPakFile(homepath, gamedir, fname))
		{
			// no drama, we still check SEARCHPATH2
			Com_Printf("Sys_LoadDll(%s/%s) failed to extract library from fs_homepath\n", gamedir, name);
		}
		else
		{
			Com_Printf("Sys_LoadGameDll -> FS_CL_ExtractFromPakFile(%s, %s, %s)\n", homepath, gamedir, fname);
		}
	}
#endif

	libHandle = Sys_TryLibraryLoad(SEARCHPATH1, gamedir, fname);

	if (!libHandle && SEARCHPATH2)
	{
		libHandle = Sys_TryLibraryLoad(SEARCHPATH2, gamedir, fname);
	}

#ifndef DEDICATED
	if (extract)
	{
		if (!libHandle && !LIB_DO_UNPACK)
		{
			if (!FS_CL_ExtractFromPakFile(homepath, gamedir, fname))
			{
				Com_Printf("Sys_LoadDll(%s/%s) failed to extract library\n", gamedir, name);
				return NULL;
			}

			Com_Printf("Sys_LoadGameDll -> FS_CL_ExtractFromPakFile(%s, %s, %s)\n", homepath, gamedir, fname);
			libHandle = Sys_TryLibraryLoad(homepath, gamedir, fname);
		}

		// use League ui for download process (mod binary pk3 isn't extracted)
		if (!strcmp(name, "ui") && !libHandle && strcmp(gamedir, DEFAULT_MODGAME) != 0)
		{
			Com_Printf("Sys_LoadDll: mod initialisation - ui fallback\n");

			libHandle = Sys_TryLibraryLoad(homepath, DEFAULT_MODGAME, fname);

			if (!libHandle)
			{
				libHandle = Sys_TryLibraryLoad(basepath, DEFAULT_MODGAME, fname);
			}
		}
	}
#endif

	if (!libHandle)
	{
		Com_Printf("Sys_LoadDll(%s/%s) failed to load library\n", gamedir, name);
		return NULL;
	}

	dllEntry    = (void(QDECL *)(intptr_t(QDECL *)(intptr_t, ...)))Sys_LoadFunction(libHandle, "dllEntry");
	*entryPoint = (VM_EntryPoint_t)Sys_LoadFunction(libHandle, "vmMain");

	if (!*entryPoint || !dllEntry)
	{
		Com_Printf("Sys_LoadDll(%s/%s) failed to find vmMain function: %s\n", gamedir, name, Sys_LibraryError());
		Sys_UnloadLibrary(libHandle);

		return NULL;
	}

	Com_Printf("Sys_LoadDll(%s/%s) found vmMain function at %p\n", gamedir, name, *entryPoint);
	dllEntry(systemcalls);

	return libHandle;
}

void Sys_ParseArgsDrawBanner(FILE *stream)
{
	static int alreadyDrawn = qfalse;
	if (!alreadyDrawn)
	{
		alreadyDrawn = qtrue;
		fprintf(stream,
		        "  ███████╗████████╗   ██╗     ███████╗ ██████╗  █████╗  ██████╗██╗   ██╗\n"
		        "  ██╔════╝╚══██╔══╝██╗██║     ██╔════╝██╔════╝ ██╔══██╗██╔════╝╚██╗ ██╔╝\n"
		        "  █████╗     ██║   ╚═╝██║     █████╗  ██║  ███╗███████║██║      ╚████╔╝\n"
		        "  ██╔══╝     ██║   ██╗██║     ██╔══╝  ██║   ██║██╔══██║██║       ╚██╔╝\n"
		        "  ███████╗   ██║   ╚═╝███████╗███████╗╚██████╔╝██║  ██║╚██████╗   ██║\n"
		        "  ╚══════╝   ╚═╝      ╚══════╝╚══════╝ ╚═════╝ ╚═╝  ╚═╝ ╚═════╝   ╚═╝\n"
#ifdef DEDICATED
		        "    Dedicated Server\n"
#endif
		        "    Version: %s\n"
		        "\n",
		        PRODUCT_VERSION_STR
		        );
	}
}

void Sys_ParseArgsShowHelpAndExit(int ret)
{
	FILE *stream = (ret == 0) ? stdout : stderr;
	Sys_ParseArgsDrawBanner(stream);
	fprintf(stream,
	        "Usage:\n"
#ifndef DEDICATED
	        "  <etl-bin> [option]* [--] [launch options]*\n"
#else
	        "  <etlded-bin> [option]* [--] [launch options]*\n"
#endif
	        "\n"
	        "Options:\n"
	        "  -h, --help                 Show help and exit\n"
	        "  -v, --version              Show version and exit\n"
#ifndef DEDICATED
	        "  -t, --title <title>        Set the game window title\n"
#endif
	        "\n"
	        "Launch Options:\n"
	        "  see https://etlegacy.readthedocs.io/en/latest/commands.html\n"
	        "  and https://etlegacy.readthedocs.io/en/latest/cvars.html\n"
	        "\n"
	        "Examples:\n"
#ifndef DEDICATED
	        "  <etl-bin> +connect 127.0.0.1:27960 +exec my_localhost_server_config.cfg\n"
	        "  <etl-bin> +devmap radar\n"
	        "  <etl-bin> --title ETLOther -- +set fs_homepath my_other_homepath +sv_pure 0\n"
#else
	        "  <etlded-bin> +dedicated 1 +sv_hostname 'WolfLANServer' +map radar\n"
	        "  <etlded-bin> +dedicated 2 +sv_hostname 'WolfInternetServer' +set net_port 27960 +map radar\n"
	        "  <etlded-bin> +exec my_server_config.cfg\n"
#endif
	        "\n"
	        );
	Sys_Exit(ret);
}

void Sys_ParseArgsError(const char *msg)
{
	Sys_ParseArgsDrawBanner(stderr);
	if (msg != NULL)
	{
		fprintf(stderr, "  ERROR: %s\n", msg);
	}
	Sys_ParseArgsShowHelpAndExit(1);
}

/**
 * @brief Consumes a ParseArgs sub-arg.
 * @return 'qtrue' in case of an error
 */
int Sys_ParseArgsConsumeSubarg(int argc, char **argv, int *i, char **dest)
{
	(*i)++;

	if ((*i) >= argc || argv[*i][0] == '\0' || !Q_stricmp(argv[*i], "--\0"))
	{
		return qtrue;
	}
	// spit out any arg that starts with "+" - as that is likely a mistake
	else if (argv[*i][0] == '+')
	{
		fprintf(stderr, "ERROR: Rejecting sub arg: '%s' as it starts via '+', which likely is a mistake - if you disagree escape the first character via '\\+'\n", argv[*i]);
		return qtrue;
	}
	// we support consuming args that want to start with '+' as long as it's escaped via '\+' tho
	else if (argv[*i][0] == '\\' && argv[*i][1] == '+')
	{
		Q_strncpyz(&argv[*i][0], &argv[*i][1], strlen(argv[*i]));
	}

	*dest    = argv[*i];
	argv[*i] = NULL;

	return qfalse;
}

/**
 * @brief Parses passed process arguments
 * @param[in] argc
 * @param[in,out] argv
 */
void Sys_ParseArgs(int argc, char **argv)
{
	for (int i = 0; i < argc; ++i)
	{
		if (!Q_stricmp(argv[i], "--"))
		{
			return;
		}
		// --help -- print help info
		else if (!Q_stricmp(argv[i], "--help") ||
		         !Q_stricmp(argv[i], "-h"))
		{
			Sys_ParseArgsShowHelpAndExit(0);
		}
		// --version -- prints version info and quits
		else if (!Q_stricmp(argv[i], "--version") ||
		         !Q_stricmp(argv[i], "-v"))
		{
#ifdef DEDICATED
			fprintf(stdout, "%s %s dedicated server (%s)\n", Q3_VERSION, CPUSTRING, __DATE__);
#else
			fprintf(stdout, "Client: %s\n", ET_VERSION);
			fprintf(stdout, "Masked as: " FAKE_VERSION "\n");
#endif
			fprintf(stdout, "Built: %s\n", PRODUCT_BUILD_TIME);
			fprintf(stdout, "Build features: %s\n", PRODUCT_BUILD_FEATURES);
			Sys_Exit(0);
		}
#ifndef DEDICATED
		// --title -- allows to set a custom window title
		else if (!Q_stricmp(argv[i], "--title") ||
		         !Q_stricmp(argv[i], "-t"))
		{
			if (Sys_ParseArgsConsumeSubarg(argc, argv, &i, &GlobalGameTitle))
			{
				Sys_ParseArgsError(va("Option '%s' expected an argument: <title>\n", argv[i - 1]));
			}
			argv[i - 1] = NULL;
		}
#endif
		// let's try to catch some errors
		else if (!strncmp(argv[i], "--", 2))
		{
			Sys_ParseArgsError(va("Unknown arg: '%s'\n\n", argv[i]));
		}
	}
}

/**
 * @brief Sys_BuildCommandLine
 * @param[in] argc
 * @param[in] argv
 * @param[out] buffer
 * @param[in] bufferSize
 */
void Sys_BuildCommandLine(int argc, char **argv, char *buffer, size_t bufferSize)
{
	int i = 0;
	// Concatenate the command line for passing to Com_Init
	for (i = 1; i < argc; i++)
	{
		// 'Sys_ParseArgs' sets arguments it consumes to 'NULL', simply skip them
		if (argv[i] == NULL)
		{
			continue;
		}

		{
			const qboolean containsSpaces = (qboolean)(strchr(argv[i], ' ') != NULL);

			// Allow URIs to be passed without +connect
			if (!Q_stricmpn(argv[i], "et://", 5) && Q_stricmpn(argv[i - 1], "+connect", 8))
			{
				Q_strcat(buffer, bufferSize, "+connect ");
			}

			// Allow demo files to be passed without +demo for playback
			if (FS_IsDemoExt(argv[i], -1) && Q_stricmpn(argv[i - 1], "+demo", 5) && Q_stricmpn(argv[i - 1], "+record", 7))
			{
				Q_strcat(buffer, bufferSize, "+demo dirty ");
			}

			if (containsSpaces)
			{
				Q_strcat(buffer, bufferSize, "\"");
			}

			Q_strcat(buffer, bufferSize, argv[i]);

			if (containsSpaces)
			{
				Q_strcat(buffer, bufferSize, "\"");
			}

			Q_strcat(buffer, bufferSize, " ");
		}
	}
}

#ifndef DEFAULT_BASEDIR
#       define DEFAULT_BASEDIR Sys_BinaryPath()
#endif

/**
 * @brief Sys_SigHandler
 * @param[in] signal
 */
void Sys_SigHandler(int signal)
{
	static qboolean signalcaught = qfalse;

	if (signalcaught)
	{
		fprintf(stderr, "DOUBLE SIGNAL FAULT: Received signal %d, exiting...\n",
		        signal);
	}
	else
	{
		signalcaught = qtrue;
#ifndef DEDICATED
		CL_Shutdown();
#endif
		SV_Shutdown(va("Received signal %d", signal));
	}

	if (signal == SIGTERM || signal == SIGINT)
	{
		Sys_Exit(1);
	}
	else if (signal == SIGSEGV)
	{
#if defined(__linux__) && !defined(__ANDROID__)
		Sys_Backtrace(signal);
		// NOTE : must not exit here, otherwise OS might not create coredumps
#else
		Sys_Exit(signal);
#endif
	}
	else
	{
		Sys_Exit(2);
	}
}

/**
 * @brief Sys_SetUpConsoleAndSignals
 */
void Sys_SetUpConsoleAndSignals(void)
{
#ifndef USE_WINDOWS_CONSOLE
	CON_Init();
#endif

// don't set signal handlers for anything that will generate coredump (in DEBUG builds)
#if !defined(ETLEGACY_DEBUG)
	signal(SIGILL, Sys_SigHandler);
	signal(SIGFPE, Sys_SigHandler);
	signal(SIGSEGV, Sys_SigHandler);
#endif
	signal(SIGINT, Sys_SigHandler);
	signal(SIGTERM, Sys_SigHandler);
}

#if defined(__EMSCRIPTEN__) && defined(DEDICATED)
#include <emscripten.h>
#include "../server/server.h"

/**
 * @brief One pass of the server, called by its worker from a timer and when
 * packets arrive. Com_Frame runs a game frame only when one is due (sv_fps).
 *
 * @return milliseconds until the next game frame is due
 */
EMSCRIPTEN_KEEPALIVE int Sys_EmscriptenServerFrame(void)
{
	Com_Frame();
	return SV_MsecToNextFrame();
}

/**
 * @brief Run a console command (room settings, kick, map).
 */
EMSCRIPTEN_KEEPALIVE void Sys_EmscriptenServerCommand(const char *command)
{
	Cbuf_AddText(va("%s\n", command));
}

/**
 * @brief Who is on the server, for the host's page.
 * @return a line per player: slot, address, team, muted, name
 */
EMSCRIPTEN_KEEPALIVE const char *Sys_EmscriptenServerPlayers(void)
{
	static char players[MAX_CLIENTS * (MAX_NAME_LENGTH + 64)];
	int         i;

	players[0] = '\0';
	if (!svs.clients || !com_sv_running->integer)
	{
		return players;
	}
	for (i = 0; i < sv_maxclients->integer; i++)
	{
		const client_t *cl   = &svs.clients[i];
		const char     *info = sv.configstrings[CS_PLAYERS + i];

		if (cl->state < CS_CONNECTED || !info)
		{
			continue;
		}
		Q_strcat(players, sizeof(players), va("%i %s ", i, NET_AdrToStringNoPort(&cl->netchan.remoteAddress)));
		Q_strcat(players, sizeof(players), va("%i ", Q_atoi(Info_ValueForKey(info, "t"))));
		Q_strcat(players, sizeof(players), va("%i ", Q_atoi(Info_ValueForKey(info, "mu"))));
		Q_strcat(players, sizeof(players), va("%s\n", cl->name));
	}
	return players;
}
#elif defined(__EMSCRIPTEN__)
#include <emscripten.h>
#include "../client/client.h"

/**
 * @brief Called by the page when it is closed or navigated away from.
 *
 * Tells the server we left (the same "disconnect" the console command
 * sends), so the player slot frees at once instead of after the server's
 * timeout. Nothing else: CL_Disconnect also loads the main menu, which would
 * hold up the closing tab. Safe to call when not connected.
 */
EMSCRIPTEN_KEEPALIVE void Sys_EmscriptenPageHide(void)
{
	if (cls.state >= CA_CONNECTED)
	{
		CL_AddReliableCommand("disconnect");
		CL_WritePacket();
		CL_WritePacket();
		CL_WritePacket();
	}
}

static qboolean sys_paused = qfalse;

/**
 * @brief Stop drawing while the player is out of the match, and start again.
 * (emscripten_pause_main_loop would end the program: nothing else keeps the
 * runtime alive.)
 */
EMSCRIPTEN_KEEPALIVE void Sys_EmscriptenPause(int pause)
{
	sys_paused = pause ? qtrue : qfalse;
}

/**
 * @brief Run a console command, for buttons on the page (call a vote).
 */
EMSCRIPTEN_KEEPALIVE void Sys_EmscriptenCommand(const char *command)
{
	Cbuf_AddText(va("%s\n", command));
}

qboolean sys_skipRender = qfalse;
static double sys_lastFrameMs;
static double sys_lastPaintMs;
static double sys_paintPeriodMs = 1000.0 / 60.0;
static double sys_paintWorkMs;
static double sys_busyMs;
static struct
{
	int count;
	int late;
	double longestGap;
	double work;
	double mostWork;
} sys_paints;

static void Sys_EmscriptenRunFrame(qboolean render)
{
	// from start to start: on a slow computer a picture takes most of the time
	// until the next one, and the input frame between them must not be lost
	sys_lastFrameMs = emscripten_get_now();
	sys_skipRender  = !render;
	CL_ViewerFrame();
	Com_Frame();
	sys_skipRender = qfalse;
}

/**
 * @brief Input and network frame, called by the page from a timer.
 *
 * The browser only paints at the display rate (often 60 Hz). Between paints,
 * run frames without drawing at com_maxfps (default 125), like the desktop
 * game: mouse input is read, user commands are sent and packets are received
 * every ~8 ms instead of every ~17 ms.
 *
 * The time between two paints is divided evenly (one such frame in the middle
 * at 60 Hz, none at 120 Hz). A frame every 8 ms of its own would drift against
 * the paints and make commands of 8, 8 and 1 ms, and the game rounds the
 * player's speed after every command: such short ones move a little differently.
 *
 * @return milliseconds until the next frame is due
 */
EMSCRIPTEN_KEEPALIVE double Sys_EmscriptenTick(void)
{
	extern cvar_t *com_maxfps;
	double        interval = 1000.0 / Com_Clamp(30, 250, com_maxfps ? com_maxfps->integer : 125);
	double        now      = emscripten_get_now();
	double        due      = sys_lastFrameMs + interval;

	if (now - sys_lastPaintMs < sys_paintPeriodMs * 3.0)
	{
		// ...unless there is hardly time for the pictures themselves
		int    parts = sys_paintWorkMs > sys_paintPeriodMs * 0.7 ? 1 : MAX(1, (int)(sys_paintPeriodMs / interval + 0.5));
		double part  = sys_paintPeriodMs / parts;
		int    next  = (int)((sys_lastFrameMs - sys_lastPaintMs) / part + 1.5);

		if (next < parts)
		{
			due = sys_lastPaintMs + next * part;
		}
		else
		{
			// the paint comes next; go on without it only when it is late
			due = MAX(sys_lastPaintMs + next * part, sys_lastFrameMs + part) + part / 2.0;
		}
	}

	if (due - now > 0.5)
	{
		return due - now;
	}
	Sys_EmscriptenRunFrame(qfalse);
	return interval / 2.0;
}

/// How far the game goes on in this frame, 0 to leave that to Com_Frame
int sys_stepMsec = 0;

/// Time on the wall since the last frame, whatever the speed of the match
float sys_frameMsec = 0.f;

/// when the browser says the picture it asks for is due
EM_JS(double, Sys_EmscriptenPaintTime, (void), {
	return document.timeline.currentTime || performance.now();
});

#define AWAY_MS 250.0

/// Screens faster than this get every second picture: evenly 250 on one of
/// 500 Hz, where few computers keep up and the misses would show
#define LEAST_GAP_MS 2.6f

static float sys_leastGapMs = LEAST_GAP_MS;

/**
 * @brief Draws no more pictures a second than this, which keeps a phone cool
 * @param[in] fps 0 for as many as the screen shows
 */
EMSCRIPTEN_KEEPALIVE void Sys_EmscriptenMaxFps(int fps)
{
	// a little less than the time between two: a screen's own are never exact
	sys_leastGapMs = fps > 0 ? MAX(LEAST_GAP_MS, 880.f / fps) : LEAST_GAP_MS;
}

/**
 * @brief Works out sys_stepMsec from when the pictures are due
 *
 * Whole milliseconds measured whenever a frame happens to run are too coarse
 * for a fast screen: at 500 Hz they come as 1, 2 or 3 and everything judders,
 * and slow motion can't go below 1. So the rest is kept for the next frame.
 *
 * A gap (a hidden tab, a map that loads) is left out: the match stands still
 * rather than being caught up with.
 *
 * @return qfalse if it is too early for another picture
 */
static qboolean Sys_EmscriptenStep(void)
{
	static double last, rest;
	double        due = Sys_EmscriptenPaintTime();
	double        gap = due - last;

	last           = due;
	gap            = gap < 0.0 || gap > AWAY_MS ? sys_paintPeriodMs : gap;
	sys_frameMsec += gap;
	rest          += gap * (com_timescale ? com_timescale->value : 1.0);

	if (sys_frameMsec < sys_leastGapMs)
	{
		return qfalse;
	}
	sys_stepMsec = (int)rest;
	rest        -= sys_stepMsec;
	return sys_stepMsec > 0;
}

static void Sys_EmscriptenFrame(void)
{
	extern void wgl_Present(void);
	double      now = emscripten_get_now();
	double      gap = now - sys_lastPaintMs;

	if (sys_paused)
	{
		return;
	}

	// a missed paint is not a slower screen
	if (gap > 3.0 && gap < sys_paintPeriodMs * 1.5)
	{
		sys_paintPeriodMs += (gap - sys_paintPeriodMs) * 0.05;
	}
	else if (gap < 100.0)
	{
		sys_paintPeriodMs += (gap - sys_paintPeriodMs) * 0.01;
	}
	sys_lastPaintMs = now;

	if (!Sys_EmscriptenStep())
	{
		return;
	}
	Sys_EmscriptenRunFrame(qtrue);
	sys_stepMsec  = 0;
	sys_frameMsec = 0.f;
	// submit what the renderer batched and apply gamma before the browser paints
	wgl_Present();

	sys_paints.count++;
	sys_paints.late += gap > sys_paintPeriodMs * 1.5 && gap < 10000.0;
	sys_paints.longestGap = MAX(sys_paints.longestGap, gap);
	now                   = emscripten_get_now() - now;
	sys_busyMs           += now;
	sys_paintWorkMs      += (now - sys_paintWorkMs) * 0.1;
	sys_paints.work      += now;
	sys_paints.mostWork   = MAX(sys_paints.mostWork, now);
}

/**
 * @brief Time spent on pictures since the start, in ms. When pictures come late
 * although this is little, the graphics card is what's slow.
 */
EMSCRIPTEN_KEEPALIVE double Sys_EmscriptenBusy(void)
{
	return sys_busyMs;
}

/**
 * @brief How the game is doing, for the page's match report. The pictures are
 * those since the last call, the rest counts from the start.
 * @return JSON
 */
EMSCRIPTEN_KEEPALIVE const char *Sys_EmscriptenStats(void)
{
	const char *stats = va("{\"playing\":%i,\"ping\":%i,\"team\":%i,\"health\":%i,"
	                       "\"pictures\":%i,\"latePictures\":%i,\"longestGap\":%.1f,\"work\":%.2f,\"mostWork\":%.1f,\"screen\":%.1f,"
	                       "\"inMatch\":%i,\"waiting\":%i,\"updates\":%i,\"lost\":%i,\"held\":%i,\"commands\":%i}",
	                       cls.state == CA_ACTIVE, cl.snap.valid ? cl.snap.ping : -1,
	                       cl.snap.ps.persistant[PERS_TEAM], cl.snap.ps.stats[STAT_HEALTH],
	                       sys_paints.count, sys_paints.late, sys_paints.longestGap,
	                       sys_paints.count ? sys_paints.work / sys_paints.count : 0.0, sys_paints.mostWork, 1000.0 / sys_paintPeriodMs,
	                       cl_timing.painted, cl_timing.waiting, cl_timing.updates, cl_timing.lost, cl_timing.held, cl.cmdNumber);

	Com_Memset(&sys_paints, 0, sizeof(sys_paints));
	return stats;
}

#endif

/**
 * @brief Main game loop
 */
static int Sys_GameLoop(void)
{
#if defined(__EMSCRIPTEN__) && defined(DEDICATED)
	// Return to the worker but keep everything alive: it calls Sys_EmscriptenServerFrame.
	emscripten_exit_with_live_runtime();
	return EXIT_SUCCESS;
#elif defined(__EMSCRIPTEN__)
	// Hand control to the browser. This unwinds main() and never returns.
	emscripten_set_main_loop(Sys_EmscriptenFrame, 0, 1);
	return EXIT_SUCCESS;
#else
	int return_code = EXIT_SUCCESS;
#ifdef ETLEGACY_DEBUG
	int startTime, endTime, totalMsec, countMsec;
	totalMsec = countMsec = 0;
#endif

#ifdef __clang__
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wmissing-noreturn"
#endif /* __clang__ */
	while (qtrue)
	{
#if defined(_MSC_VER) && defined(ETLEGACY_DEBUG) && !defined(_WIN64)
		// set low precision every frame, because some system calls
		// reset it arbitrarily
		_controlfp(_PC_24, _MCW_PC);
		_controlfp(-1, _MCW_EM);    // no exceptions, even if some crappy
		// syscall turns them back on!
#endif

#ifdef ETLEGACY_DEBUG
		startTime = Sys_Milliseconds();
#endif

		// Improve input responsiveness by moving sampling to other side of framerate limiter - moved to Com_Frame()
		//IN_Frame();
		Com_Frame();

#ifdef ETLEGACY_DEBUG
		endTime    = Sys_Milliseconds();
		totalMsec += endTime - startTime;
		countMsec++;

		if (com_speeds->integer)
		{
			Com_Printf("frame:%i total used:%i frame time:%i\n", countMsec, totalMsec, endTime - startTime);
		}
#endif

#ifdef MAIN_MUST_RETURN
		int code = setjmp(exit_game);

		if (code)
		{
			return_code = code;
			break;
		}
#endif
	}
#ifdef __clang__
#pragma clang diagnostic pop
#endif /* __clang__ */
	return return_code;
#endif /* __EMSCRIPTEN__ */
}

/**
 * @brief SDL_main
 * @param[in] argc
 * @param[in] argv
 * @return
 */
int main(int argc, char **argv)
{
	char commandLine[MAX_STRING_CHARS] = { 0 };

#ifdef MAIN_MUST_RETURN
	// if we have not yet hit the main loop then we exit here on error
	int code = setjmp(exit_game);

	if (code)
	{
		return code;
	}
#endif

	Sys_PlatformInit();

	// Set the initial time base
	Sys_Milliseconds();

#ifdef __APPLE__
	// This is passed if we are launched by double-clicking
	if (argc >= 2 && Q_strncmp(argv[1], "-psn", 4) == 0)
	{
		argc = 1;
	}
#endif

	// TODO : check if we shouldn't just decide to skip this call when we build
	// the Android target
	Sys_ParseArgs(argc, argv);

#if defined(__APPLE__) && !defined(DEDICATED)
	SDL_EventState(SDL_DROPFILE, SDL_ENABLE);
	// argv[0] would be /Users/seth/etlegacy/ET Legacy.app/Contents/MacOS
	// But on OS X we want to pretend the binary path is the .app's parent
	// So that way the base folder is right next to the .app allowing
	{
		char     parentdir[1024];
		CFURLRef url               = CFBundleCopyBundleURL(CFBundleGetMainBundle());
		int      quarantine_status = 0;

		quarantine_status = OSX_NeedsQuarantineFix();
		if (quarantine_status == 1)
		{
			//app restarts itself under the right path
			Sys_Exit(EXIT_SUCCESS);
		}
		else if (quarantine_status == 4)
		{
			//user canceled the dialog box
			Sys_Exit(EXIT_FAILURE);
		}
		else if (quarantine_status >= 2)
		{
			Sys_Dialog(DT_ERROR, "An error occured while removing the app quarantine flag automatically. Please read the installation instructions on removing the app quarantine on the ET: Legacy wiki:\r\n\r\nhttps://github.com/etlegacy/etlegacy/wiki/Mac-OS-X", "Can't remove app quarantine");
			Sys_Exit(EXIT_FAILURE);
		}

		if (!url)
		{
			Sys_Dialog(DT_ERROR, "A CFURL for the app bundle could not be found.", "Can't set Sys_SetBinaryPath");
			Sys_Exit(EXIT_FAILURE);
		}

		CFURLRef url2 = CFURLCreateCopyDeletingLastPathComponent(0, url);
		if (!url2 || !CFURLGetFileSystemRepresentation(url2, 1, (UInt8 *)parentdir, 1024))
		{
			Sys_Dialog(DT_ERROR, "CFURLGetFileSystemRepresentation returned an error when finding the app bundle's parent directory.", "Can't set Sys_SetBinaryPath");
			Sys_Exit(EXIT_FAILURE);
		}

		Sys_SetBinaryPath(parentdir);

		CFRelease(url);
		CFRelease(url2);
	}
#elif __ANDROID__
	Sys_SetBinaryPath(Sys_Dirname(Cmd_Argv(1)));
#else
	Sys_SetBinaryPath(Sys_Dirname(argv[0]));
#endif

#ifndef __ANDROID__
	Sys_SetDefaultInstallPath(DEFAULT_BASEDIR); // Sys_BinaryPath() by default
#else
	Sys_SetDefaultInstallPath(Cmd_Argv(1)); // Sys_BinaryPath() by default
#endif

	// Concatenate the command line for passing to Com_Init
	Sys_BuildCommandLine(argc, argv, commandLine, sizeof(commandLine));
	Sys_SetUpConsoleAndSignals();

	Com_Init(commandLine);

	//FIXME: Lets not enable this yet for normal use
#if !defined(DEDICATED) && defined(FEATURE_SSL)
	// Check for certificates
	Com_CheckCaCertStatus();
#endif

#ifdef _WIN32

#ifndef DEDICATED
	if (com_viewlog->integer)
	{
		Sys_ShowConsoleWindow(1, qfalse);
	}
	Sys_SetupDPIAwareness();
#endif

	Com_Printf("Working directory: %s\n", Sys_Cwd());

	// hide the early console since we've reached the point where we
	// have a working graphics subsystems
#ifndef ETLEGACY_DEBUG
	if (!com_dedicated->integer && !com_viewlog->integer)
	{
		Sys_ShowConsoleWindow(0, qfalse);
	}
#endif

#endif

	return Sys_GameLoop();
}
