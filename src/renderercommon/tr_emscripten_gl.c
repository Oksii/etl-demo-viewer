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
 * @file tr_emscripten_gl.c
 * @brief Emscripten link-time glue for the GL layer
 *
 * The renderer's GL calls go through the WebGL2 backend (tr_webgl.c). The
 * engine is linked with -sGL_ENABLE_GET_PROC_ADDRESS=0 because ET: Legacy
 * never looks up GL functions by name, but SDL still references the EGL
 * lookup function.
 */

#ifdef __EMSCRIPTEN__

typedef void (*etl_egl_proc_t)(void);

etl_egl_proc_t eglGetProcAddress(const char *procname)
{
	(void)procname;
	return (etl_egl_proc_t)0;
}

#endif // __EMSCRIPTEN__
