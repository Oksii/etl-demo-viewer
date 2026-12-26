#-----------------------------------------------------------------
# Emscripten / WebAssembly browser client
#-----------------------------------------------------------------
# Builds the ET: Legacy client (etl.js + etl.wasm) as an Emscripten
# MAIN_MODULE and the client mod libraries (cgame, ui) as SIDE_MODULEs that
# the engine loads with dlopen(), exactly like the native .so files.
#
# Networking uses Emscripten's SOCKFS, which carries UDP datagrams over a
# WebSocket to a gateway that relays them to a regular UDP game server.
#
# This file only runs for Emscripten builds; native builds are unchanged.

if(NOT EMSCRIPTEN)
	return()
endif()

message(STATUS "Configuring Emscripten (WebAssembly) browser client")

macro(ETL_EM_FORCE _name _value)
	set(${_name} ${_value} CACHE BOOL "" FORCE)
endmacro()

# What we build: the client and the client-side mod (cgame + ui), or with
# ETL_EM_SERVER the dedicated server and the server-side mod (qagame), which
# runs in a Web Worker of the player who hosts a room.
option(ETL_EM_SERVER "Build the in-browser server instead of the client" OFF)
if(ETL_EM_SERVER)
	set(ETL_EM_CLIENT OFF)
else()
	set(ETL_EM_CLIENT ON)
endif()
ETL_EM_FORCE(BUILD_SERVER ${ETL_EM_SERVER})
ETL_EM_FORCE(BUILD_CLIENT ${ETL_EM_CLIENT})
ETL_EM_FORCE(BUILD_MOD ON)
ETL_EM_FORCE(BUILD_CLIENT_MOD ${ETL_EM_CLIENT})
ETL_EM_FORCE(BUILD_SERVER_MOD ${ETL_EM_SERVER})
ETL_EM_FORCE(BUILD_MOD_PK3 OFF)
ETL_EM_FORCE(CROSS_COMPILE32 OFF)
ETL_EM_FORCE(ENABLE_MULTI_BUILD OFF)
ETL_EM_FORCE(RENDERER_DYNAMIC OFF)

# Renderer: the vanilla renderer keeps the original ET look.
ETL_EM_FORCE(FEATURE_RENDERER1 ${ETL_EM_CLIENT})
ETL_EM_FORCE(FEATURE_RENDERER2 OFF)
ETL_EM_FORCE(FEATURE_RENDERER_GLES OFF)
ETL_EM_FORCE(FEATURE_RENDERER_VULKAN OFF)

# Features that need OS services a browser does not have (or not yet).
ETL_EM_FORCE(FEATURE_CURL OFF)
ETL_EM_FORCE(FEATURE_SSL OFF)
ETL_EM_FORCE(FEATURE_AUTH OFF)
ETL_EM_FORCE(FEATURE_AUTOUPDATE OFF)
ETL_EM_FORCE(FEATURE_IPV6 OFF)
ETL_EM_FORCE(FEATURE_IRC_CLIENT OFF)
ETL_EM_FORCE(FEATURE_IRC_SERVER OFF)
ETL_EM_FORCE(FEATURE_OPENAL OFF)
ETL_EM_FORCE(FEATURE_THEORA OFF)
ETL_EM_FORCE(FEATURE_OGG_VORBIS OFF)
ETL_EM_FORCE(FEATURE_FREETYPE ON) # the .ttf fonts of the legacy pak; without it text falls back to id's 2003 bitmaps
ETL_EM_FORCE(FEATURE_PNG OFF)
ETL_EM_FORCE(FEATURE_DBMS OFF)
if(ETL_EM_SERVER)
	# need the database; clients learn from the server that they are off
	ETL_EM_FORCE(FEATURE_XPSAVE OFF)
	ETL_EM_FORCE(FEATURE_RATING OFF)
endif()
ETL_EM_FORCE(FEATURE_TRACKER OFF)
ETL_EM_FORCE(FEATURE_LUA OFF)
ETL_EM_FORCE(FEATURE_OMNIBOT OFF)
ETL_EM_FORCE(INSTALL_EXTRA OFF)
ETL_EM_FORCE(INSTALL_OMNIBOT OFF)
ETL_EM_FORCE(INSTALL_GEOIP OFF)
ETL_EM_FORCE(INSTALL_WOLFADMIN OFF)

# Libraries: Emscripten ports for SDL2/libjpeg/GL, bundled sources for the
# small pure-C libraries (zlib, minizip, cJSON).
ETL_EM_FORCE(BUNDLED_LIBS ON)
ETL_EM_FORCE(BUNDLED_SDL OFF)
ETL_EM_FORCE(BUNDLED_JPEG OFF)
ETL_EM_FORCE(BUNDLED_GLEW OFF)
ETL_EM_FORCE(BUNDLED_CURL OFF)
ETL_EM_FORCE(BUNDLED_OPENSSL OFF)
ETL_EM_FORCE(BUNDLED_WOLFSSL OFF)
ETL_EM_FORCE(BUNDLED_OPENAL OFF)
ETL_EM_FORCE(BUNDLED_FREETYPE ON)
ETL_EM_FORCE(BUNDLED_PNG OFF)
ETL_EM_FORCE(BUNDLED_OGG_VORBIS OFF)
ETL_EM_FORCE(BUNDLED_THEORA OFF)
ETL_EM_FORCE(BUNDLED_LUA OFF)
ETL_EM_FORCE(BUNDLED_SQLITE3 OFF)
ETL_EM_FORCE(BUNDLED_ZLIB ON)
ETL_EM_FORCE(BUNDLED_MINIZIP ON)
ETL_EM_FORCE(BUNDLED_CJSON ON)

# Dynamic linking: the engine is the main module, mods are side modules.
set_property(GLOBAL PROPERTY TARGET_SUPPORTS_SHARED_LIBS TRUE)
set(CMAKE_SHARED_MODULE_SUFFIX ".so")
set(CMAKE_SHARED_LIBRARY_SUFFIX ".so")
set(CMAKE_EXECUTABLE_SUFFIX ".js")
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# Compile-only try_compile checks (the final link needs the full flag set).
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)

set(ETL_EM_PORT_FLAGS "-sUSE_SDL=2 -sUSE_LIBJPEG=1")
# Vector instructions: a sixth less time per picture. Every browser since 2021
# (Safari since 16.4, 2023) has them.
# Messages name source files: without the folders of whoever built it.
set(ETL_EM_PATH_FLAGS "-ffile-prefix-map=${CMAKE_SOURCE_DIR}/= -ffile-prefix-map=${CMAKE_BINARY_DIR}/=")
set(CMAKE_C_FLAGS "${CMAKE_C_FLAGS} -fPIC -msimd128 ${ETL_EM_PATH_FLAGS} ${ETL_EM_PORT_FLAGS}")
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -fPIC -msimd128 ${ETL_EM_PATH_FLAGS} ${ETL_EM_PORT_FLAGS}")

# Side modules (cgame, ui).
set(CMAKE_SHARED_LINKER_FLAGS "${CMAKE_SHARED_LINKER_FLAGS} -sSIDE_MODULE=1")
set(CMAKE_MODULE_LINKER_FLAGS "${CMAKE_MODULE_LINKER_FLAGS} -sSIDE_MODULE=1")

# Main module (the engine). The JS shell lives in the etjs web client.
set(ETL_EM_CLIENT_LINK_FLAGS
	-sMAIN_MODULE=1
	-sMODULARIZE=1
	-sEXPORT_ES6=1
	-sEXPORT_NAME=createETL
	-sENVIRONMENT=web
	-sINVOKE_RUN=0
	-sEXIT_RUNTIME=1
	-sALLOW_MEMORY_GROWTH=1
	-sINITIAL_MEMORY=268435456
	-sMAXIMUM_MEMORY=2147483648
	-sSTACK_SIZE=4194304
	-sFORCE_FILESYSTEM=1
	-sGL_ENABLE_GET_PROC_ADDRESS=0
	-sMIN_WEBGL_VERSION=2
	-sMAX_WEBGL_VERSION=2
	-sWEBSOCKET_SUBPROTOCOL=binary
	-sEXPORTED_FUNCTIONS=_main,_Sys_EmscriptenPageHide,_Sys_EmscriptenTick,_Sys_EmscriptenResize,_Sys_EmscriptenCommand,_Sys_EmscriptenPause,_Sys_EmscriptenStats,_Sys_EmscriptenPageInput,_Sys_EmscriptenMaxFps,_Viewer_Seek,_Viewer_Pause,_Viewer_Grown,_Viewer_Speed,_Viewer_Follow,_Viewer_Fly,_Viewer_Stick,_Viewer_Turn,_Viewer_Nearest,_Viewer_Outside,_Viewer_State,_Viewer_Players,_Viewer_RecordingInfo,_Viewer_Key,_Viewer_ToggleConsole,_Sys_EmscriptenBusy,_Sys_EmscriptenTouch,_Sys_EmscriptenMove,_Sys_EmscriptenScreen,_Sys_EmscriptenTap,_wgl_SetScale,_free
	-sEXPORTED_RUNTIME_METHODS=FS,IDBFS,callMain,addRunDependency,removeRunDependency,SOCKFS,stringToNewUTF8,UTF8ToString
	-lidbfs.js
	-lGL
	-lGLEW
	-lwebsocket.js
	${ETL_EM_PORT_FLAGS}
)
string(REPLACE ";" " " ETL_EM_CLIENT_LINK_FLAGS "${ETL_EM_CLIENT_LINK_FLAGS}")

# The server: no graphics, sound or input. Runs in a worker (node for tests).
set(ETL_EM_SERVER_LINK_FLAGS
	-sMAIN_MODULE=1
	-sMODULARIZE=1
	-sEXPORT_ES6=1
	-sEXPORT_NAME=createETLServer
	-sENVIRONMENT=worker,node
	-sINVOKE_RUN=0
	-sEXIT_RUNTIME=1
	-sALLOW_MEMORY_GROWTH=1
	-sINITIAL_MEMORY=134217728
	-sMAXIMUM_MEMORY=1073741824
	-sSTACK_SIZE=4194304
	-sFORCE_FILESYSTEM=1
	-sWEBSOCKET_SUBPROTOCOL=binary
	-sEXPORTED_FUNCTIONS=_main,_Sys_EmscriptenServerFrame,_Sys_EmscriptenServerCommand,_Sys_EmscriptenServerPlayers,_free
	-sEXPORTED_RUNTIME_METHODS=FS,WORKERFS,callMain,SOCKFS,stringToNewUTF8,UTF8ToString
	-lworkerfs.js
	-lwebsocket.js
)
string(REPLACE ";" " " ETL_EM_SERVER_LINK_FLAGS "${ETL_EM_SERVER_LINK_FLAGS}")

add_definitions(-DETL_EMSCRIPTEN=1)
