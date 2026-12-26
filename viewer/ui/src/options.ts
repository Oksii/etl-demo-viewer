import type { Viewer } from './viewer.ts';
import type { Bind } from './binds.ts';

/** A round in the recording, ms from its start. */
export type Round = { number: number; startMs: number; endMs: number };

/** Something the timeline marks. */
export type TimelineEvent = {
	/** From the start of the recording. */
	ms: number;
	/** Whose it is: the first of the two teams or the second, whichever side they play. Null for neither. */
	team: 0 | 1 | null;
	kind: 'kill' | 'objective';
};

/** One recording: a map of the match. */
export type Item = {
	/** Its URL, or a file from the visitor's disk. */
	recording: string | File;
	/** It is still being written: it plays from its latest moment, and on as it grows. */
	live?: boolean;
	/** The map's name, the recording's own if not given. */
	map?: string;
	/** What to call it in the list of maps, its map's name if not given. */
	label?: string;
	/** A picture for behind the loading screen. */
	image?: string;
	/** The recording's size: the loading screen tells the game's own files from it. */
	bytes?: number;
	/** The match's two, for the HUD. */
	teams?: { name: string; score?: number; slots: number[] }[];
	rounds?: Round[];
	events?: TimelineEvent[];
	/** Names to show in place of those in the game, by client slot. They may have colour codes. */
	playerNames?: Record<number, string>;
};

/** One whose rest is asked for when its turn comes, for a URL that would run out. */
export type LaterItem = { label: string; load: () => Promise<Item> };
export type Entry = Item | LaterItem;

/** What can come later, or change while it plays. */
export type ItemChanges = Pick<Item, 'rounds' | 'events' | 'playerNames'>;

export type PlayerOptions = {
	/** The maps in order. */
	playlist: Entry[];
	/** The match goes on, and more maps will come: see `setPlaylist`. */
	more?: boolean;
	/** Where to begin. Without a time, a little before the first round. */
	start?: { item?: number; time?: number; slot?: number };
	/** Text of a config, run before the renderer starts. With neither this nor a HUD, a recording gets gibhub's broadcast look. */
	config?: string;
	/** More lines of config, for the visitor's mouse for example. They leave the look as it is. */
	settings?: string;
	/** Text of a hud_v<version>.dat. */
	hud?: string;
	/** For a player's own demo: the HUDs in it to choose from. */
	huds?: string[];
	/** Which of them to begin with, if the visitor chose none before. */
	pickedHud?: string;
	/** For recordings: the visitor's own config and HUD, over the look above. They can turn each off in the bar. */
	own?: {
		config?: string;
		/** Text of a hud_v<version>.dat, the names of the HUDs in it, and the one to begin with. */
		hud?: string;
		huds?: string[];
		pickedHud?: string;
	};
	/** The visitor's own keys, and what they are bound to. */
	binds?: Bind[];
	/** The link in the corner. */
	back?: { href: string; label: string };
	/** Shows a button for picture in picture beside full screen's. The page moves the player. */
	onPictureInPicture?: () => void;
	/**
	 * Fills the card over the timeline for a moment, given in ms. The element is
	 * the same every time. `wide` is for a phone: there is no height for much.
	 */
	renderPreview?: (element: HTMLElement, ms: number, wide: boolean) => void;
	/** Every few seconds, and with every other player and map, for the page's link. The slot is null in the free camera. */
	onChange?: (now: { item: number; time: number; slot: number | null }) => void;
	/** Folders of the game's paks and of the maps, dl.etl.lol if not given. */
	paksUrl?: string;
	mapsUrl?: string;
	/** The game's console output. */
	onLog?: (line: string) => void;
	/** The viewer itself (viewer/README.md), once it plays. */
	onReady?: (viewer: Viewer) => void;
};
