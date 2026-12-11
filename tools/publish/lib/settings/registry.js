'use strict';
// The one declared list of every setting the publish tool reads. Each entry says what the
// setting is called, what it takes, what it is when left out, and the sentences the
// settings page uses. Nothing here may require this file back (no cycle).
//
// Entry fields: name (the new name), type (a key of TYPES), values / aliases / integer / min / max /
// of / shape (what the type needs), default, fallback (the word used when an unset setting is still
// needed; read as unset), guards (the hiding side), onFault, open, was (the names this setting had
// in the old layout, in order of precedence: each { name, in: 'vault' for _meta/vault-config.md or
// 'site' for the site's vault.config.json, read: false when the old name is reported but its value
// is not read, carryOnly: true when the reader neither reads nor reports it and only the move carries it, shows: the plain words for what that value changes on the site, told when the move carries it }; the first 'vault' one is where the old file holds it), legacyKind (scalar, list or
// map: the setting is also a key of the site file, named by its 'site' was), legacyMerge (how the
// two old files combine: union, stricter or perKey), legacyOnly (exists only in the old file; its
// name stays the old one), retired (read by nothing: a vault that writes it is warned; `retiredSays` finishes the sentence "<name> ..."), state, container (a parent that holds only other settings),
// keepOnFault (an unreadable value is kept as written), keys (the only keys a map may hold),
// onWhenSet (the switch is on when the setting this names holds text), defaultFromVaultFolder (unset, the
// value is the vault folder's name), settable, group, does, left_out, same (how the build decides two entries of a list are one:
// 'heading', 'folder', 'callout' or 'name'; for a `listOfMaps`, the field two entries are told apart by; absent means exact text),
// fields (a `listOfMaps` entry's keys: { key: { required?: true } }, each text), siteFallback (one of the five keys the site
// folder's vault.config.json once held; config.js gives it to the config object under that key), stepsFrom (the site's package.json script a build-steps list was; one left there stops the build), check ('output' or 'keep': a rule on the value
// beyond its type, folders.js) and stopOnFault (an unreadable value stops the build, as a hiding setting does).
// The entries that carry `legacyKind` stay in the order of the old moved-key table.

const { SKINS, FRAME_IDS } = require('../skins');
const { SYSTEM_IDS, SYSTEM_NAMES, SYSTEM_ALIASES } = require('../shared-lists');
const { VALID_PRESETS, GENRE_ALIASES } = require('../theme');

// The skin a sheet wears when neither the character nor the campaign names one. The setting reads
// as unset then (it has no `default`), so the sheet code asks for this word, `fallback`, instead.
const SKIN_FALLBACK = 'plain';

// The game systems the setting takes, from the shared list: each id with its name, then the aliases.
const SYSTEM_SHAPE = `${SYSTEM_IDS.map((id) => `\`${id}\` (${SYSTEM_NAMES[id]})`).join(', ')}; the short names ${
  Object.keys(SYSTEM_ALIASES).map((a) => `\`${a}\``).join(', ').replace(/, ([^,]*)$/, ' and $1')} work too`;

const GROUPS = [
  { id: 'vault', title: 'The vault' },
  { id: 'site', title: 'The site itself' },
  { id: 'published', title: 'What gets published' },
  { id: 'theme', title: 'Theme' },
  { id: 'sheets', title: 'Character sheets' },
  { id: 'live', title: 'Live play' },
  { id: 'landing', title: 'The landing page' },
  { id: 'story', title: 'Story pages' },
  { id: 'props', title: 'Props' },
  { id: 'lists', title: 'Lists and pictures' },
  { id: 'limits', title: 'Limits' },
  { id: 'images', title: 'Drawing pictures' },
  { id: 'gm', title: 'The GM site' },
];

const ON_OFF = { true: 'on', yes: 'on', false: 'off', no: 'off' };

// What each built-in hide entry is for, in a few plain words: the build says it when a list the vault owns lacks the entry
// (entry-faults.js, `hide-list-gap`), and the update says it when it offers a new one (`added`). Every entry of `default` has one.
const SECTION_WHYS = {
  'GM Notes': 'the GM\'s own notes on a page',
  'DM Notes': 'the GM\'s own notes on a page, under the other common name',
  'Player Notes': 'what one player wrote down, not for the others',
  'Source References': "where a note's facts came from",
  'Reconciliation Context': 'what the last session left to settle, for prep',
  'Handoff to Reconcile': 'what the wrap-up hands to the next prep',
  'Dormant Threads': 'threads parked when the party left a place or arc, kept for the GM',
};
const FIELD_WHYS = {
  secrets: 'what the GM knows about a note and the players do not',
  current_plan: "the GM's plan for a character or faction right now",
  plan_progress: 'how far that plan has got',
  gm_notes: "the GM's own notes in a note's header",
  prep_notes: 'prep for a session, for the GM',
  reliability: 'how sure a clue is, for the GM',
  voice: 'how a character or the campaign is told, for the GM only',
};

const REGISTRY = [
  // The vault itself
  {
    name: 'vault.kept_by', type: 'choice', values: ['gm', 'player'], default: 'gm', group: 'vault',
    does: 'Who keeps this vault: `gm` for the game master, `player` for a player keeping notes on a campaign they are in',
    left_out: '`gm`',
  },
  {
    name: 'vault.campaign', type: 'text', defaultFromVaultFolder: true, group: 'vault',
    shape: "the campaign's name",
    does: "The campaign's name",
    left_out: "The vault folder's name",
  },

  // The status words a note's `status:` is compared with. A word in a note is trimmed and lower-cased first.
  { name: 'vault.statuses', type: 'map', container: true },
  {
    name: 'vault.statuses.out_of_play', type: 'list', of: 'status words', group: 'vault',
    default: ['dead', 'deceased', 'kia', 'retired', 'departed', 'missing', 'unknown', 'inactive', 'npc', 'destroyed', 'dissolved'],
    does: 'The statuses that take a character out of play. A character with one leaves the party board and the active team on the landing page, and is listed under "In Memoriam" there and under "Out of Play" on the party page instead; their sheet page stays. An empty list means nobody is ever out of play',
    left_out: '`dead`, `deceased`, `kia`, `retired`, `departed`, `missing`, `unknown`, `inactive`, `npc`, `destroyed`, `dissolved`',
  },
  {
    name: 'vault.statuses.fallen', type: 'list', of: 'status words', group: 'vault',
    default: ['dead', 'deceased', 'kia', 'missing', 'unknown'],
    does: 'The statuses that put a character under "Fallen" on the Story page. Each must also be in `vault.statuses.out_of_play`; one that is not is left out, with a warning. `retired` always has its own group',
    left_out: '`dead`, `deceased`, `kia`, `missing`, `unknown`',
  },
  {
    name: 'vault.statuses.gone', type: 'list', of: 'status words', group: 'vault',
    default: ['dead', 'deceased', 'destroyed', 'kia', 'dissolved'],
    does: 'The statuses of things that no longer exist. A note with one is left off the landing page\'s "NPCs in Play" and "Latest Locations" unless the latest session mentions it. An empty list drops nothing',
    left_out: '`dead`, `deceased`, `destroyed`, `kia`, `dissolved`',
  },

  // The run sheet's fight rows are coloured by side. The colours are a vault setting, so they follow the campaign.
  {
    name: 'vault.run_sheet.side_colours', type: 'choice', values: ['pens', 'colour_blind', 'own'], default: 'pens', group: 'vault',
    does: "Which colours the run sheet gives the sides in a fight (party, ally, foe, neutral): `pens` for the green, purple, red and grey pens, `colour_blind` for a set that stays apart for colour-blind eyes, `own` for the four in `vault.run_sheet.own_colours`",
    left_out: '`pens`',
  },
  { name: 'vault.run_sheet.own_colours', type: 'map', container: true },
  {
    name: 'vault.run_sheet.own_colours.pc', type: 'text', default: '#2c7739', shape: 'a colour like #2c7739', group: 'vault',
    does: "The party's colour on the run sheet when `vault.run_sheet.side_colours` is `own`. One colour, used in both light and dark mode",
    left_out: '`#2c7739`',
  },
  {
    name: 'vault.run_sheet.own_colours.ally', type: 'text', default: '#7a3fb0', shape: 'a colour like #7a3fb0', group: 'vault',
    does: "The allies' colour on the run sheet when `vault.run_sheet.side_colours` is `own`. One colour, used in both light and dark mode",
    left_out: '`#7a3fb0`',
  },
  {
    name: 'vault.run_sheet.own_colours.foe', type: 'text', default: '#b3261e', shape: 'a colour like #b3261e', group: 'vault',
    does: "The foes' colour on the run sheet when `vault.run_sheet.side_colours` is `own`. One colour, used in both light and dark mode",
    left_out: '`#b3261e`',
  },
  {
    name: 'vault.run_sheet.own_colours.neutral', type: 'text', default: '#646870', shape: 'a colour like #646870', group: 'vault',
    does: "The neutral parties' colour on the run sheet when `vault.run_sheet.side_colours` is `own`. One colour, used in both light and dark mode",
    left_out: '`#646870`',
  },

  // Flicking isn't an event (one run sheet spec 5.8): the players' screen stays instant, the session record counts what
  // stayed up this long.
  {
    name: 'vault.run_sheet.counts_after_seconds', type: 'number', integer: true, min: 0, max: 60, default: 5, group: 'vault',
    does: "How long something must stay on the players' screen before the record counts it as shown",
    left_out: '`5`',
  },
  // How the run sheet's fight takes damage: the acting panel's Damage / healing controls always; the old type-in box
  // on every row only when this is on (#916).
  {
    name: 'vault.run_sheet.row_damage_box', type: 'switch', default: false, group: 'vault',
    does: 'Whether each fight row on the run sheet keeps the type-in damage box (`-12`, `9 cut skull`, `f-3`) beside its HP. Off, damage and healing go in the acting panel\'s Damage / healing controls',
    left_out: 'Off',
  },
  // A map the run sheet can show (its Map mode, and over everything on the players' screen): two HTML files in the vault,
  // the GM's and the players' (map-file.js). Only `players` is needed; without it there is no Map button.
  { name: 'vault.run_sheet.map', type: 'map', container: true },
  {
    name: 'vault.run_sheet.map.players', type: 'text', shape: 'a path in the vault, like `_meta/tooling/star-map/star-map-player.html`', group: 'vault',
    does: "The players' copy of a map the run sheet can show, an HTML file in the vault. Set, the run sheet has a Map button, and the GM can put this file up on the players' screen. It is the only file the players' screen is ever given",
    left_out: 'No Map button',
  },
  {
    name: 'vault.run_sheet.map.gm', type: 'text', shape: 'a path in the vault, like `_meta/tooling/star-map/star-map.html`', group: 'vault',
    does: "The GM's own copy of that map (it may hold secrets), shown in the run sheet's Map mode. Never sent to the players' screen",
    left_out: "The players' copy",
  },
  {
    name: 'vault.run_sheet.map.label', type: 'text', default: 'Map', group: 'vault',
    does: "The Map button's name on the run sheet, like `Star Map`",
    left_out: '`Map`',
  },
  // Retired with the old run sheet page (one run sheet): the Stage has no sections to show one at a time. The update
  // takes it out of a vault that still writes it (run-sheet-one-section-retired).
  {
    name: 'vault.run_sheet.one_section', type: 'any', retired: true, group: 'vault',
    retiredSays: 'is no longer used: the run sheet is one page; the update removes it',
  },

  // Numbers the vault scripts (not the site build) read
  {
    name: 'vault.stale_after_sessions', type: 'number', integer: true, min: 1, default: 3, group: 'vault',
    does: 'How many sessions a draft note, or a character\'s open thread, can go untouched before the checks call it stale',
    left_out: '`3`',
  },
  {
    name: 'vault.name_match', type: 'number', min: 0, max: 1, default: 0.85, group: 'vault',
    does: 'How alike two note names must be, from `0` (anything) to `1` (identical), before the name check lists them as too close. The check\'s `--threshold` option overrides it for one run',
    left_out: '`0.85`',
  },
  {
    name: 'vault.voices', type: 'switch', default: true, group: 'vault',
    does: 'Whether the skills keep a short voice for the campaign and each storied character, draft missing ones for the GM to approve, and write story prose in them. Off, story prose takes its tone from the genre, as before',
    left_out: 'On',
  },
  { name: 'vault.index', type: 'map', container: true },
  {
    name: 'vault.index.recent_changes', type: 'number', integer: true, min: 0, default: 20, group: 'vault',
    does: 'How many lines the "Recent Changes" list in `_meta/index.md` keeps when the index is rebuilt, counting the line for the rebuild itself; `0` and `1` both keep only that line',
    left_out: '`20`',
  },
  {
    name: 'vault.index.description_chars', type: 'number', integer: true, min: 1, default: 80, group: 'vault',
    does: 'How many characters of a note\'s description the index shows beside its link',
    left_out: '`80`',
  },

  // Drawing pictures
  { name: 'vault.images', type: 'map', container: true },
  {
    name: 'vault.images.auto', type: 'switch', default: false, group: 'images',
    does: 'Whether the apprentice may draw pictures without asking you first, inside the limits below',
    left_out: 'Off',
  },
  {
    name: 'vault.images.attempt_limit', type: 'number', min: 0, default: 10, group: 'images',
    does: 'The most one attempt at a picture may cost, in US cents; a picture that would cost more is not sent',
    left_out: '`10`',
  },
  {
    name: 'vault.images.redraws', type: 'number', integer: true, min: 0, default: 1, group: 'images',
    does: 'How many times the apprentice may redraw a picture that came out wrong before it stops and asks you',
    left_out: '`1`',
  },
  {
    name: 'vault.images.run_cap', type: 'number', min: 0, default: 200, group: 'images',
    does: 'The most one batch of pictures planned together may cost, redraws included, in US cents',
    left_out: '`200`',
  },
  {
    name: 'vault.images.month_cap', type: 'number', min: 0, default: 2000, group: 'images',
    does: 'The most the apprentice may spend on pictures in one month, in US cents',
    left_out: '`2000`',
  },
  {
    name: 'vault.images.unpriced', type: 'switch', default: false, group: 'images',
    does: 'Whether the apprentice may draw with a model whose price it does not know, without asking you first',
    left_out: 'Off',
  },
  {
    name: 'vault.images.thinking', type: 'switch', default: true, group: 'images',
    does: 'Whether the picture service may think before it draws. On, it follows the fine details of a request more closely; pictures cost a little more, the cost varies, and the limit for one attempt is a likely ceiling and not a guarantee (the cap per run and the month\'s ceiling still count what was really spent). Off, the apprentice asks for the least thinking the model allows, which costs less and keeps the cost of a picture steady',
    left_out: 'On',
  },
  {
    name: 'vault.images.kinds', type: 'list', of: 'note types', group: 'images',
    default: ['npc', 'location', 'faction', 'organization', 'item', 'creature', 'heritage', 'document', 'scene'],
    does: 'The kinds of note the apprentice may draw a picture for; player characters are left out unless you add them',
    left_out: 'Every kind except player characters',
  },
  {
    name: 'vault.images.source', type: 'choice', values: ['codex', 'self', 'service'], group: 'images',
    does: 'Which system draws this campaign\'s pictures, always your choice. `codex`: an installed Codex signed in with a ChatGPT plan, using its own image tool (no money counted). `self`: the apprentice\'s own image tool, when it has one (no money counted). `service`: the picture service and model below, on your key (paid, inside the limits)',
    left_out: 'None chosen; the apprentice asks (a service and model you have set count as choosing `service`)',
  },
  {
    name: 'vault.images.service', type: 'choice', values: ['gemini'], group: 'images',
    does: 'Which picture service draws for this campaign',
    left_out: 'None chosen; the apprentice asks',
  },
  {
    name: 'vault.images.model', type: 'text', group: 'images',
    does: 'Which model at that service draws the pictures',
    left_out: 'None chosen; the apprentice asks',
  },
  {
    name: 'vault.images.price', type: 'number', min: 0, group: 'images',
    does: 'What one picture costs on the chosen model, in US cents, when the apprentice does not know that model\'s price. Stated, the limits apply; left out, see `vault.images.unpriced`',
    left_out: 'Not stated',
  },
  {
    name: 'vault.images.guidance', type: 'text', default: '_Campaign/Image_Guidance.md', group: 'images',
    does: 'The note that holds your guidance on how this campaign\'s pictures should look',
    left_out: '`_Campaign/Image_Guidance.md`',
  },

  // The site itself
  {
    name: 'player_site.publish', was: [{ name: 'publish.site', in: 'vault' }], type: 'switch', onFault: false, onWhenSet: 'player_site.folder', group: 'site',
    does: 'Whether this vault has a site',
    left_out: 'On when a site folder is set (`player_site.folder`), otherwise off',
  },
  {
    name: 'player_site.folder', was: [{ name: 'publish.site_dir', in: 'vault' }], type: 'text', group: 'site',
    shape: 'a folder path',
    does: 'The folder on this computer that holds the site',
    left_out: 'Setting up a site writes it',
  },
  {
    name: 'player_site.title', was: [{ name: 'publish.site_title', in: 'vault' }, { name: 'siteTitle', in: 'site' }], type: 'text', legacyKind: 'scalar', group: 'site',
    does: 'The name in the menu bar and the browser tab',
    left_out: 'No title; setting up a site writes one',
  },
  {
    name: 'player_site.footer', was: [{ name: 'publish.footer', in: 'vault' }, { name: 'footer', in: 'site' }], type: 'text', legacyKind: 'scalar', group: 'site',
    does: 'A line at the foot of every page',
    left_out: 'No footer',
  },
  {
    name: 'player_site.credit', type: 'switch', default: true, onFault: false, group: 'site',
    does: 'The site\'s credit to GM-Apprentice, linked to gmapprentice.com: a small raven at the end of the header on a computer, the raven and a line at the end of every page, under your own footer, and a line at the foot of the phone menu. Never on the GM site, nor on a handout\'s own styled page',
    left_out: 'On',
  },
  {
    name: 'player_site.features.search', was: [{ name: 'publish.search', in: 'vault' }, { name: 'searchEnabled', in: 'site' }], type: 'switch', default: true, legacyKind: 'scalar', group: 'site',
    does: 'The search box',
    left_out: 'On',
  },
  {
    name: 'player_site.features.link_previews', was: [{ name: 'publish.link_previews', in: 'vault' }], type: 'choice', values: ['on', 'desktop', 'off'], aliases: ON_OFF, default: 'on', group: 'site',
    does: 'The small card that opens when a reader rests on a link to another page, or taps it once on a phone. `on` shows it everywhere; `desktop` keeps it to a mouse and keyboard, so on a phone a tap goes straight to the page',
    left_out: '`on`',
  },
  {
    name: 'player_site.features.connections', was: [{ name: 'publish.connections', in: 'vault' }], type: 'choice', values: ['tree', 'web', 'cards', 'off'],
    aliases: { true: 'tree', on: 'tree', yes: 'tree', false: 'off', no: 'off' }, default: 'tree', group: 'site',
    does: "How the Connections section on a page is drawn: what the page's subject is tied to, in tabs by kind (people, places, organisations and so on), with pages that only mention it in a last tab. `tree` is a branching list, readable on a phone; `web` puts the subject in the middle with names around it; `cards` gives a card for each; `off` leaves out the section and the list of mentions. `on`, `yes` and `true` read as `tree`; `no` and `false` as `off`",
    left_out: '`tree`',
  },
  {
    name: 'player_site.not_found', was: [{ name: 'publish.four_oh_four.message', in: 'vault' }, { name: 'fourOhFour.message', in: 'site', carryOnly: true, shows: "Your site's 'page not found' message" }], type: 'text', default: 'This page is not available.', group: 'site',
    does: 'The words a reader sees after following a link to a page that is not there',
    left_out: '"This page is not available."',
  },
  // The five keys the site folder's vault.config.json used to hold (`siteFallback`; a key left there stops the build);
  // `check` and `stopOnFault` keep a build from cleaning a folder it is unsure of.
  {
    name: 'player_site.url', was: [{ name: 'siteUrl', in: 'site' }], type: 'text', legacyKind: 'scalar', siteFallback: true, group: 'site',
    shape: 'a web address',
    does: "The site's public address. A site that lives in a sub-folder of its host, such as a project page on GitHub, takes its base path from this",
    left_out: 'No address; a Cloudflare site is then taken to be at `https://<project>.pages.dev`',
  },
  {
    name: 'player_site.host', was: [{ name: 'host', in: 'site' }], type: 'choice', values: ['github-pages', 'cloudflare-pages'], default: 'cloudflare-pages', legacyKind: 'scalar', siteFallback: true, group: 'site',
    does: 'Where the site is hosted: `github-pages` or `cloudflare-pages`. Only `cloudflare-pages` can run the live features (live stats, the change-request inbox). Any other word is reported, and `cloudflare-pages` is used',
    left_out: '`cloudflare-pages`',
  },
  {
    name: 'player_site.output', was: [{ name: 'outputDir', in: 'site' }], type: 'text', check: 'output', stopOnFault: true, default: 'docs', legacyKind: 'scalar', siteFallback: true, group: 'site',
    shape: 'a folder inside the site folder',
    does: "The folder the finished pages are written to, inside the site folder. Each build empties it first (except what `player_site.keep` names), so it can be neither the site folder itself nor a folder outside it; a setting that breaks this stops the build",
    left_out: '`docs`',
  },
  {
    name: 'player_site.cloudflare_project', was: [{ name: 'cloudflarePagesProject', in: 'site' }], type: 'text', legacyKind: 'scalar', siteFallback: true, group: 'site',
    does: "The site's project name on Cloudflare, when it differs from the site folder's name",
    left_out: "The site folder's name",
  },
  {
    name: 'player_site.keep', was: [{ name: 'preserveDirs', in: 'site' }], type: 'list', of: 'folder names', check: 'keep', stopOnFault: true, default: [], legacyKind: 'list', siteFallback: true, group: 'site',
    does: 'Folders inside the output folder that a rebuild must leave alone, each a plain folder name (no slashes). A setting that breaks this stops the build',
    left_out: 'None: a rebuild empties the output folder',
  },
  {
    name: 'player_site.before_build', type: 'list', of: 'commands', default: [], stepsFrom: 'prebuild', group: 'site',
    does: 'Commands the publish tool runs, in order, in the site folder, before it builds. A command that fails stops the build and nothing is published',
    left_out: 'None',
  },
  {
    name: 'player_site.after_build', type: 'list', of: 'commands', default: [], stepsFrom: 'postbuild', group: 'site',
    does: 'Commands the publish tool runs, in order, in the site folder, after every page is written (image tidying, extra pages). A command that fails stops the build and nothing is published',
    left_out: 'None',
  },
  {
    name: 'player_site.own_pages', type: 'list', of: 'addresses on the site', default: [], group: 'site',
    does: "Pages of your own that an after_build step puts on the site, each by its address on the site (`map/index.html`). Each is shown under the site's menu bar, your page in a frame filling the window below it, with no change to your page: it moves to `<name>.own.html` beside the address. Add its menu entry with `player_site.menu_extra`",
    left_out: 'None',
  },
  {
    name: 'player_site.menu_extra', type: 'listOfMaps', fields: { label: { required: true }, link: { required: true }, group: {} }, same: 'label', default: [], group: 'site',
    does: "Extra entries in the site's menu. `link` is the name of a page, a web address (`https://…`), or an address on the site (`tables/index.html`). `group` puts the entry under one of the menu's groups (`Story`, `Characters`, `World`, `Reference`) or makes a new one; with none it stands on its own after the groups. A link to a note that has no page is left out, with a warning",
    left_out: 'No extra entries',
  },

  // The GM site: a second copy of the site for the GM, never put online. Its own entries; every other per-site
  // player_site setting also has a twin under gm_site (generated below).
  {
    name: 'gm_site.publish', type: 'switch', default: false, group: 'gm',
    does: 'Whether this vault has a GM site: a second copy of the site with every note shown and the hidden parts marked (the `gm_site.show.*` switches choose which), for you at the table. It is never put online',
    left_out: 'Off',
  },
  {
    name: 'gm_site.folder', type: 'text', group: 'gm',
    shape: 'a folder path',
    does: "The folder the GM site's pages are written to. It holds built pages only, and cannot be the player site's folder, inside it, or hold it. Turning the GM site on with this unset makes one beside the player site's folder",
    left_out: "A folder beside the player site's, made when the GM site is turned on",
  },
  { name: 'gm_site.show', type: 'map', container: true },
  {
    name: 'gm_site.show.notes', type: 'switch', default: true, group: 'gm',
    does: "Notes the player site leaves out (prep, drafts, the ones held back by the publish list) get a page, marked. A session's Play Notes, Export and Table Log always get a page on the GM site, whatever this says",
    left_out: 'On',
  },
  {
    name: 'gm_site.show.sections', type: 'switch', default: true, group: 'gm',
    does: 'Sections the player site hides (by heading) are shown, marked',
    left_out: 'On',
  },
  {
    name: 'gm_site.show.fields', type: 'switch', default: true, group: 'gm',
    does: 'Frontmatter fields the player site hides are listed in a panel at the top of the page, marked',
    left_out: 'On',
  },
  {
    name: 'gm_site.show.relationships', type: 'switch', default: true, group: 'gm',
    does: 'Relationships the player site hides (GM-only ones) are shown, marked',
    left_out: 'On',
  },
  {
    name: 'gm_site.show.gm_only_blocks', type: 'switch', default: true, group: 'gm',
    does: 'GM-only blocks (`<!-- gm-only -->`) are shown, marked',
    left_out: 'On',
  },
  {
    name: 'gm_site.show.spoilers', type: 'switch', default: true, group: 'gm',
    does: 'Spoiler blocks (`<!-- spoiler -->`) are shown, marked',
    left_out: 'On',
  },
  {
    name: 'gm_site.show.callouts', type: 'switch', default: true, group: 'gm',
    does: 'Callouts the player site hides are shown, marked',
    left_out: 'On',
  },
  {
    name: 'gm_site.show.withheld_names', type: 'switch', default: true, group: 'gm',
    does: 'Names the player site prints as "someone" or "somewhere" are printed in full, marked with what players see',
    left_out: 'On',
  },
  {
    name: 'gm_site.show.comments', type: 'switch', default: false, group: 'gm',
    does: 'Comments in a note (`%% ... %%`) are shown, marked. They are off by default: most are notes to yourself, not things to run',
    left_out: 'Off',
  },

  // What gets published
  {
    name: 'player_site.hide.mode', was: [{ name: 'publish.mode', in: 'vault' }], type: 'any', retired: true, group: 'published',
    retiredSays: 'is no longer used: the GM site is what `full` was; the update removes it, or moves a `full` vault to a GM site',
  },
  {
    name: 'player_site.folder_map', was: [{ name: 'publish.folder_map', in: 'vault' }, { name: 'folderMap', in: 'site' }], type: 'map', open: true, default: {}, stopOnFault: true, folderValues: true, legacyKind: 'map', group: 'published',
    shape: 'a vault folder and its address, one pair to a line',
    does: 'Which vault folders are published, and the web address each gets',
    left_out: 'Nothing is mapped; setting up a site writes the standard map',
  },
  {
    name: 'vault.attachments', was: [{ name: 'publish.attachments_dir', in: 'vault' }, { name: 'attachmentsDir', in: 'site' }], type: 'text', default: '_attachments', legacyKind: 'scalar', group: 'published',
    shape: 'a folder name',
    does: 'The vault folder that holds pictures',
    left_out: '`_attachments`',
  },
  {
    name: 'vault.system', was: [{ name: 'publish.system', in: 'vault' }, { name: 'system', in: 'site' }], type: 'choice', values: SYSTEM_IDS, aliases: SYSTEM_ALIASES, keepOnFault: true, legacyKind: 'scalar', group: 'site',
    shape: SYSTEM_SHAPE,
    does: 'The game system, which decides how a character sheet is drawn. `coc-7e-regency` changes two things from `coc-7e`: the Regency skill list on every sheet, and the masthead label "Regency Cthulhu" for a PC with no era',
    left_out: "A plain character page with no system's sheet",
  },
  {
    name: 'vault.setting_year', was: [{ name: 'setting_year', in: 'vault' }], type: 'text', group: 'site',
    shape: 'a year',
    does: 'An in-game year, shown on the landing page when the campaign overview gives no current date, and on a Call of Cthulhu sheet beside its era.',
    left_out: 'Nothing shown',
  },
  {
    name: 'player_site.hide.folders', was: [{ name: 'publish.exclude_dirs', in: 'vault' }, { name: 'excludeDirs', in: 'site' }], type: 'list', same: 'folder', of: 'folders', default: ['_meta', '_Templates'], guards: true,
 legacyKind: 'list', legacyMerge: 'union', group: 'published',
    does: 'Vault folders never published. The plugin\'s own working folders (`_midwife`, `_QA`, `_inbox`) never are, whatever this list holds',
    left_out: '`_meta`, `_Templates`',
  },
  {
    name: 'player_site.hide.sections', was: [{ name: 'publish.exclude_sections', in: 'vault' }, { name: 'excludeSections', in: 'site' }], type: 'list', same: 'heading', of: 'headings',
    default: ['GM Notes', 'DM Notes', 'Player Notes', 'Source References', 'Reconciliation Context', 'Handoff to Reconcile', 'Dormant Threads'],
    guards: true, legacyKind: 'list', legacyMerge: 'union', group: 'published',
    does: 'Headings whose text is never published, on any page, however the heading is dressed (bold, a colon, a link)',
    left_out: '`GM Notes`, `DM Notes`, `Player Notes`, `Source References`, `Reconciliation Context`, `Handoff to Reconcile`, `Dormant Threads`',
    // See player_site.hide.fields: the update offers this to a list the vault owns.
    added: [{ entry: 'Dormant Threads', since: '1.12.8', why: SECTION_WHYS['Dormant Threads'] }],
    whys: SECTION_WHYS,
  },
  {
    name: 'player_site.hide.fields', was: [{ name: 'publish.exclude_fields', in: 'vault' }, { name: 'excludeFields', in: 'site' }], type: 'list', of: 'field names',
    default: ['secrets', 'current_plan', 'plan_progress', 'gm_notes', 'prep_notes', 'reliability', 'voice'],
    guards: true, legacyKind: 'list', legacyMerge: 'union', group: 'published',
    does: 'Fields in the block at the top of a note (between its `---` lines) that are never shown',
    left_out: '`secrets`, `current_plan`, `plan_progress`, `gm_notes`, `prep_notes`, `reliability`, `voice`',
    // Entries put in the default after vaults began owning their lists. A list the GM owns replaces the
    // default, so an entry added later reaches that vault only if it adds it itself.
    added: [{ entry: 'voice', since: '1.11.2', why: FIELD_WHYS.voice }],
    whys: FIELD_WHYS,
  },
  {
    name: 'player_site.hide.callouts', was: [{ name: 'publish.exclude_callouts', in: 'vault' }, { name: 'excludeCallouts', in: 'site' }], type: 'switchOrList', same: 'callout', of: 'callout types', default: false, onFault: true, guards: true,
 legacyKind: 'scalar', legacyMerge: 'stricter', group: 'published',
    does: 'Whether Obsidian callouts (`> [!note]`) are left out',
    left_out: 'Off; a site set up by the apprentice starts with it on',
  },
  {
    name: 'player_site.hide.drafts', was: [{ name: 'publish.exclude_drafts', in: 'vault' }], type: 'switch', default: false, onFault: true, guards: true, group: 'published',
    does: 'Whether a note with `canon_status: DRAFT` at its top is left off the site',
    left_out: 'Off: drafts publish with a "Draft" badge',
  },
  {
    name: 'publish.overrides', legacyOnly: true, type: 'map', guards: true,
  },
  {
    name: 'player_site.hide.field_exceptions', was: [{ name: 'publish.overrides.fields', in: 'vault' }], type: 'map', open: true, default: {}, guards: true, group: 'published',
    shape: "a note's path from the top of the vault, in quotes, then `include:` and the field names",
    does: 'Lets one note show a field that `player_site.hide.fields` hides everywhere else',
    left_out: 'No exceptions',
  },
  {
    name: 'player_site.hide.declined', type: 'list', of: 'built-in entries', default: [], group: 'published',
    does: 'Built-in entries of `player_site.hide.sections` or `player_site.hide.fields` that you chose not to hide in your own list. Naming an entry here does not show it: leave it out of your own list to show it. This only stops the build warning that your own list lacks it, and it has no effect while the vault uses the built-in list. A name that is in neither built-in list is warned about, since it does nothing',
    left_out: 'None: every built-in entry your own list lacks is warned about',
  },

  // Theme
  {
    name: 'player_site.theme.genre', was: [{ name: 'publish.theme.genre', in: 'vault' }], type: 'choice', values: [...VALID_PRESETS], aliases: GENRE_ALIASES, group: 'theme',
    does: 'A ready-made look: colours, lettering and section names. A genre the tool does not know is reported, and the site keeps the plain dark look',
    left_out: 'No preset',
  },
  {
    name: 'player_site.theme.palette.primary', was: [{ name: 'publish.theme.palette.primary', in: 'vault' }], type: 'text', default: '#1a2f3a', group: 'theme',
    shape: 'a colour',
    does: "The main colour of your own palette. The four colours are set together: set all four, or none. Setting any one replaces the genre's colours, and a colour you leave out takes the built-in one",
    left_out: "No palette: the genre's colours, or the built-in ones. With a palette, a colour left out is the built-in `#1a2f3a`",
  },
  {
    name: 'player_site.theme.palette.accent', was: [{ name: 'publish.theme.palette.accent', in: 'vault' }], type: 'text', default: '#3d8a7a', group: 'theme',
    shape: 'a colour',
    does: "The accent colour of your own palette. The four colours are set together: set all four, or none. Setting any one replaces the genre's colours, and a colour you leave out takes the built-in one",
    left_out: "No palette: the genre's colours, or the built-in ones. With a palette, a colour left out is the built-in `#3d8a7a`",
  },
  {
    name: 'player_site.theme.palette.background', was: [{ name: 'publish.theme.palette.background', in: 'vault' }], type: 'text', default: '#e8f0f3', group: 'theme',
    shape: 'a colour',
    does: "The page background colour of your own palette. The four colours are set together: set all four, or none. Setting any one replaces the genre's colours, and a colour you leave out takes the built-in one",
    left_out: "No palette: the genre's colours, or the built-in ones. With a palette, a colour left out is the built-in `#e8f0f3`",
  },
  {
    name: 'player_site.theme.palette.text', was: [{ name: 'publish.theme.palette.text', in: 'vault' }], type: 'text', default: '#1a1a1a', group: 'theme',
    shape: 'a colour',
    does: "The text colour of your own palette. The four colours are set together: set all four, or none. Setting any one replaces the genre's colours, and a colour you leave out takes the built-in one",
    left_out: "No palette: the genre's colours, or the built-in ones. With a palette, a colour left out is the built-in `#1a1a1a`",
  },
  {
    name: 'player_site.theme.fonts.heading', was: [{ name: 'publish.theme.fonts.heading', in: 'vault' }], type: 'text', default: 'system-ui', group: 'theme',
    shape: "a typeface's name",
    does: 'The lettering for headings',
    left_out: "The preset's lettering, or the reader's own system font",
  },
  {
    name: 'player_site.theme.fonts.body', was: [{ name: 'publish.theme.fonts.body', in: 'vault' }], type: 'text', default: 'system-ui', group: 'theme',
    shape: "a typeface's name",
    does: 'The lettering for body text',
    left_out: "The preset's lettering, or the reader's own system font",
  },
  {
    name: 'player_site.theme.fonts.label', type: 'text', group: 'theme',
    shape: "a typeface's name",
    does: 'The lettering for the menu, labels, table heads, badges, buttons, meta lines and date labels (`--font-label`). Loaded the same way as the heading and body lettering',
    left_out: 'Each keeps the lettering it has',
  },
  {
    name: 'player_site.theme.fonts.source', was: [{ name: 'publish.theme.fonts.source', in: 'vault' }], type: 'choice', values: ['google', 'self-host', 'local'], default: 'google', group: 'theme',
    does: 'Where the lettering comes from: `self-host` (the site downloads the typefaces once and serves them itself), `google` (the reader\'s browser fetches them from Google Fonts) or `local` (your own font files). With `self-host` a reader\'s browser never contacts Google. A source the tool does not know is reported, and `google` is used',
    left_out: '`google`: what a vault that never set a source gets',
  },
  {
    name: 'player_site.theme.fonts.files', was: [{ name: 'publish.theme.fonts.files', in: 'vault' }], type: 'any', default: [], group: 'theme',
    shape: 'a list of font files, each with a `family`, a `path`, and optionally a `weight` and `style`',
    does: 'Your own font files, each listed with its `family` (the typeface\'s name) and `path` (the file\'s place in the vault); used when the source is `local`',
    left_out: 'No files',
  },
  {
    name: 'player_site.theme.campaign_image', was: [{ name: 'publish.theme.campaign_image', in: 'vault' }, { name: 'campaignImage', in: 'site', carryOnly: true, shows: 'Your campaign picture (shown on the landing page and the \'page not found\' page)' }], type: 'text', group: 'theme',
    shape: "a picture's path in the vault",
    does: 'The large picture at the top of the landing page',
    left_out: 'No picture',
  },
  {
    name: 'player_site.theme.page_banner', type: 'picture', group: 'theme',
    does: "A picture at the top of every note's page that names none of its own in a `banner:` field. It is a path in the vault, or a `[[link]]` to a picture there or in the attachments folder; `image`, `link` and `alt` work as a section banner's do. A note's `banner:` names a picture in the attachments folder for its own page, and `banner: false` leaves that page without one. Section lists keep their own banners. A file that is missing from the vault is reported and the pages show no banner",
    left_out: 'No picture: a note shows a banner only when it names one',
  },
  {
    name: 'player_site.theme.default_mode', was: [{ name: 'publish.theme.default_mode', in: 'vault' }], type: 'choice', values: ['system', 'dark', 'light'], default: 'system', group: 'theme',
    does: 'Whether a reader starts in light or dark',
    left_out: "`system`: follows the reader's device",
  },
  {
    name: 'player_site.theme.tagline', was: [{ name: 'publish.theme.tagline', in: 'vault' }, { name: 'landingTagline', in: 'site', read: false }], type: 'text', group: 'theme',
    does: 'One sentence under the title on the landing page',
    left_out: 'No tagline',
  },
  {
    name: 'player_site.theme.hooks', type: 'switch', default: false, group: 'theme',
    does: "Writes the attributes a theme can style by on every page: the page's type, its title and title block, the first paragraph of a note's text and a key on each section heading (listed in docs/theme-hooks.md). Off, pages carry only the classes they always have",
    left_out: 'Off',
  },
  {
    name: 'player_site.theme.stylesheets', type: 'list', of: 'stylesheet paths', default: [], group: 'theme',
    does: "More stylesheets on every page, each a `.css` file's path in the vault (or, when the vault has no file there, in the site folder). Each is copied to the site's `css/extra/` and linked after the tool's own stylesheets and before `css/overrides.css`, in the order written. A file that is missing or is not a `.css`, or a second file of the same name, is reported and left out",
    left_out: 'None',
  },
  {
    name: 'player_site.lists.section_titles', was: [{ name: 'publish.section_titles', in: 'vault' }], type: 'map', default: {}, keys: ['locations', 'factions', 'items', 'creatures', 'documents'], group: 'theme',
    shape: '`locations`, `factions`, `items`, `creatures`, `documents`, each a title',
    does: 'Your own headings for the lists of locations, factions, items, creatures and documents',
    left_out: "Plain titles, or the genre's own",
  },

  // Character sheets
  {
    name: 'player_site.sheets.show', was: [{ name: 'publish.character_sheets', in: 'vault' }], type: 'switch', default: true, onFault: false, group: 'sheets',
    does: "Whether a character's page carries its sheet",
    left_out: 'On',
  },
  {
    name: 'player_site.sheets.prose_sections', was: [{ name: 'publish.pc_prose_sections', in: 'vault' }], type: 'list', same: 'heading', of: 'headings', default: [], group: 'sheets',
    does: "With sheets off, extra sections of a character's note that are still published",
    left_out: 'Only the built-in ones: Background, Current Status, Notes, Relationships, Appearances, Further Appearances, Fellow Investigators, Encounters with Strange Entities, Friends & Rivals and Long-Term Projects',
  },
  {
    name: 'player_site.sheets.skin', was: [{ name: 'publish.sheet_skin', in: 'vault' }], type: 'choice', values: Object.keys(SKINS), fallback: SKIN_FALLBACK, group: 'sheets',
    does: 'The look of every character sheet',
    left_out: `\`${SKIN_FALLBACK}\``,
  },
  {
    name: 'player_site.sheets.frame', was: [{ name: 'publish.sheet_frame', in: 'vault' }], type: 'choice', values: ['none', ...FRAME_IDS], group: 'sheets',
    does: 'The ornament round each portrait',
    left_out: "The skin's own frame",
  },
  {
    name: 'player_site.sheets.crest', was: [{ name: 'publish.sheet_crest', in: 'vault' }, { name: 'sheet_crest', in: 'site' }], type: 'text', legacyKind: 'scalar', group: 'sheets',
    shape: "a picture's path in the vault",
    does: 'A crest or wax seal at the head of a Call of Cthulhu sheet',
    left_out: 'No crest',
  },
  {
    name: 'player_site.sheets.header_facts', type: 'list', of: 'field names', default: ['occupation', 'age', 'nationality'], group: 'sheets',
    does: "The facts shown under a character's name, as the names of fields in their note, for a character whose note has no `display_meta` of its own. An empty list shows none",
    left_out: '`occupation`, `age`, `nationality`',
  },
  {
    name: 'player_site.features.tohit_calculator', was: [{ name: 'publish.tohit_calculator', in: 'vault' }], type: 'choice', values: ['on', 'off'], aliases: ON_OFF, default: 'on', group: 'sheets',
    does: "The to-hit calculator on a GURPS character's Combat tab",
    left_out: '`on`',
  },
  {
    name: 'player_site.sheets.gurps_reference_tables', type: 'switch', default: true, group: 'sheets',
    does: "The rules reference at the foot of a GURPS character's Combat tab (the Hit Location and Size and Speed/Range tables). Off, the tab has no reference block. The to-hit calculator has its own switch (`player_site.features.tohit_calculator`, on unless turned off) and, while it is on, still carries the hit-location penalties and the range bands in its own data on the same tab: turn it off too to leave those numbers out",
    left_out: 'On',
  },
  {
    name: 'player_site.sheets.coc_skill_list', type: 'switch', default: true, group: 'sheets',
    does: "Whether a Call of Cthulhu character's skills are laid over the built-in skill list with its starting values (Regency Cthulhu's list on a Regency site). Off, the sheet lists only the skills the character's note has, with the values written there",
    left_out: 'On',
  },
  {
    name: 'vault.dndbeyond_sync', was: [{ name: 'publish.dndbeyond_sync', in: 'vault' }], type: 'choice', values: ['build', 'manual'], default: 'manual', group: 'sheets',
    does: 'When D&D characters that carry a D&D Beyond link are brought up to date: `build` before each site update, or `manual` only when you ask',
    left_out: '`manual`',
  },

  // Live play
  {
    name: 'player_site.features.live_stats', was: [{ name: 'publish.live_stats', in: 'vault' }, { name: 'publish.backend.statusBar', in: 'vault' }, { name: 'backend.statusBar', in: 'site' }], type: 'switch', default: false, onFault: false, group: 'live',
    does: 'Players change hit points, spent resources and conditions on their own sheet during a session, and the party board follows. For Call of Cthulhu, GURPS and D&D; it does nothing for Pathfinder or Forged in the Dark',
    left_out: 'Off',
  },
  {
    name: 'player_site.features.inbox', was: [{ name: 'publish.inbox', in: 'vault' }, { name: 'publish.backend.inbox', in: 'vault' }, { name: 'backend.inbox', in: 'site' }], type: 'switch', default: false, onFault: false, group: 'live',
    does: 'A box on each character page for sending the GM a request or a question',
    left_out: 'Off',
  },

  // The landing page (the whole `landing` map is one old-file key, merged key by key)
  { name: 'player_site.landing', was: [{ name: 'publish.landing', in: 'vault' }, { name: 'landing', in: 'site' }], type: 'map', container: true, legacyKind: 'map', legacyMerge: 'perKey' },
  {
    name: 'player_site.landing.max_npcs', was: [{ name: 'publish.landing.max_npcs', in: 'vault' }], type: 'number', integer: true, min: 0, default: 6, group: 'landing',
    does: 'How many people appear under "NPCs in Play"; `0` shows none',
    left_out: '`6`',
  },
  {
    name: 'player_site.landing.max_locations', was: [{ name: 'publish.landing.max_locations', in: 'vault' }], type: 'number', integer: true, min: 0, default: 4, group: 'landing',
    does: 'How many places appear under "Latest Locations"; `0` shows none',
    left_out: '`4`',
  },
  {
    name: 'player_site.landing.max_events', was: [{ name: 'publish.landing.max_events', in: 'vault' }], type: 'number', integer: true, min: 0, default: 4, group: 'landing',
    does: 'How many events appear under "Latest Events"; `0` shows none',
    left_out: '`4`',
  },
  {
    name: 'player_site.landing.recency_window', was: [{ name: 'publish.landing.recency_window', in: 'vault' }], type: 'number', integer: true, min: 0, default: 3, group: 'landing',
    does: 'How many recent sessions decide who and what is "in play"; `0` counts none',
    left_out: '`3`',
  },
  {
    name: 'player_site.landing.featured_npcs', was: [{ name: 'publish.landing.featured_npcs', in: 'vault' }], type: 'list', same: 'name', of: 'note names', default: [], group: 'landing',
    does: 'People pinned to the front of their row, in your order',
    left_out: 'Nobody pinned',
  },
  {
    name: 'player_site.landing.featured_locations', was: [{ name: 'publish.landing.featured_locations', in: 'vault' }], type: 'list', same: 'name', of: 'note names', default: [], group: 'landing',
    does: 'The same, for places',
    left_out: 'Nothing pinned',
  },
  {
    name: 'player_site.landing.quick_links', was: [{ name: 'publish.landing.quick_links', in: 'vault' }], type: 'list', same: 'name', of: 'note names', default: [], group: 'landing',
    does: 'A short row of links on the page',
    left_out: 'No row',
  },
  {
    name: 'player_site.landing.explore_descriptions', was: [{ name: 'publish.landing.explore_descriptions', in: 'vault' }], type: 'map', open: true, group: 'landing',
    shape: '`characters`, `locations`, `story`, `factions`, `items`, `creatures`, `events`, each a sentence',
    does: 'Your own line under each card in the "Explore the World" row',
    left_out: "The genre's lines, or plain ones",
  },

  { name: 'player_site.landing.banner', type: 'map', container: true },
  {
    name: 'player_site.landing.banner.title', type: 'text', group: 'landing',
    does: 'The heading of a banner between the top of the landing page and "Latest Session". Plain text, shown as written. A banner shows when it has a title, text or picture',
    left_out: 'No banner',
  },
  {
    name: 'player_site.landing.banner.text', type: 'text', group: 'landing',
    does: 'The words in the banner, under its heading. Plain text, shown as written',
    left_out: 'No words',
  },
  {
    name: 'player_site.landing.banner.link', type: 'text', group: 'landing',
    does: 'Makes the whole banner a link. It is the name of a page, a web address (`https://…`), or an address on the site (`tables/index.html`). A link to a note that has no page is left out, with a warning; a link with nothing else set shows no banner',
    left_out: 'Not a link',
  },
  {
    name: 'player_site.landing.banner.image', type: 'text', group: 'landing',
    shape: "a picture's path in the vault, or a web address",
    does: "A picture at the top of the banner. A file that is missing from the vault, or outside it, is reported and the banner shows without it",
    left_out: 'No picture',
  },

  // The landing page's title area (#530): today's card, or the campaign picture edge to edge under the menu
  { name: 'player_site.landing.hero', type: 'map', container: true },
  {
    name: 'player_site.landing.hero.layout', type: 'choice', values: ['card', 'full-bleed'], default: 'card', group: 'landing',
    does: "How the top of the landing page is laid out. `card`: the campaign picture, title, tagline and dates in a rounded box. `full-bleed`: the picture runs edge to edge under the menu, with the title, tagline and dates over it on a shade of the hero colour; the menu sits over the picture on the landing page only",
  },
  {
    name: 'player_site.landing.hero.focus', type: 'position', group: 'landing',
    does: 'With a `full-bleed` hero, the part of the picture kept in view when it is cropped to fill the width, as CSS writes a position (`20% center` keeps the left fifth in view)',
    left_out: 'The middle of the picture',
  },
  {
    name: 'player_site.landing.hero.focus_narrow', type: 'position', group: 'landing',
    shape: 'a picture position, as for `focus`',
    does: 'The same as `focus`, on a screen narrower than 768 pixels (a phone), where a wide picture is cropped hardest',
    left_out: 'The `focus`',
  },
  {
    name: 'player_site.landing.hero.align', type: 'choice', values: ['left', 'center'], default: 'center', group: 'landing',
    does: 'Where the title, tagline and dates sit in the landing page\'s title area, card or full-bleed',
  },

  // The Story pages
  { name: 'player_site.story', type: 'map', container: true },
  {
    name: 'player_site.story.moments', type: 'switch', default: true, onFault: false, guards: true, group: 'story',
    does: "The Memorable Moments section of a session's wrap-up, shown as cards after the story on its Story page. Off, the section is left out of the site: no page, search entry, link preview or Connections text holds it. The GM site still shows the cards, marked",
    left_out: 'On',
  },
  {
    name: 'player_site.story.pictures', type: 'switch', default: true, group: 'story',
    does: "Pictures of the people and places a Story page's recap names, set in the text beside the first paragraph that mentions each (two at most beside one paragraph), once a chapter: a page pictured on an earlier session Story page of its chapter is not pictured again. The chapter's own Story page pictures on its own and uses up nothing for its sessions. A picture comes from the page's `portrait`, or from a scene played that session, beside the paragraph naming the most of its places and people; player characters and NPCs marked `companion: true` are left out. Off, no pictures are added; pictures you put in the recap stay",
    left_out: 'On',
  },
  {
    name: 'player_site.story.scene_pictures', type: 'choice', values: ['inline', 'float', 'mixed'], default: 'inline', group: 'story',
    does: "How the pictures of scenes played in a session are set on its Story page (people and places keep to the side, whatever this says): `inline` puts each across the full width of the page, after the paragraph it depicts, like a plate in a book; `float` sets it beside that paragraph, to the right and the left in turn; `mixed` goes in threes, the first a full-width picture and the next two beside their paragraphs, and so on. A picture you embed in the recap yourself (`![[pic.png]]`, or `![[pic.png|caption]]` for a caption) is always a full-width picture, where you put it. Only used while `player_site.story.pictures` is on",
    left_out: 'Inline',
  },

  // The props page: one page listing every prop the site shows, and its box on the landing page
  { name: 'player_site.props', type: 'map', container: true },
  {
    name: 'player_site.props.title', type: 'text', group: 'props',
    does: 'The name of the page listing every prop the players have, and of its link in the menu. Plain text, shown as written',
    left_out: 'Props',
  },
  {
    name: 'player_site.props.address', type: 'text', group: 'props',
    does: 'Where that page is on the site: a path ending in .html. One inside a folder the site keeps (player_site.keep) replaces the file there',
    left_out: '`props/index.html`',
  },
  {
    name: 'player_site.props.cover', type: 'text', group: 'props',
    shape: "a picture's path in the vault, a web address, or a [[prop note]]",
    does: 'A picture at the top of the page, or a prop (as a [[link]]) shown there as a link to it, and left out of the page\'s lists. A file that is missing from the vault, or outside it, or a prop the site does not publish with a page, is reported and the page shows without it',
    left_out: 'No picture',
  },
  {
    name: 'player_site.props.intro', type: 'text', group: 'props',
    does: 'A paragraph under the title. Plain text, shown as written',
    left_out: 'No paragraph',
  },
  {
    name: 'player_site.landing.latest_props', type: 'number', integer: true, min: 0, default: 0, group: 'props',
    does: 'How many of the newest props the landing page shows in a box, with a link to all of them; 0 shows none',
    left_out: '`0`',
  },
  {
    name: 'player_site.landing.latest_props_title', type: 'text', group: 'props',
    does: "The heading of the landing page's newest-props box. Empty: \"Latest from <props page title>\"",
    left_out: '`Latest from` and the props page title',
  },

  // The Gazetteer: one page listing every map by place
  { name: 'player_site.gazetteer', type: 'map', container: true },
  {
    name: 'player_site.gazetteer.name', type: 'text', default: 'Gazetteer', group: 'site',
    does: 'The name of the page listing every map by place, and of its link in the menu. Plain text, shown as written. The page is at `gazetteer/index.html`; a note of yours that lands at that address stops the build',
    left_out: '`Gazetteer`',
  },

  // Limits
  { name: 'player_site.limits', type: 'map', container: true },
  {
    name: 'player_site.limits.timeline_events', type: 'number', integer: true, min: 0, default: 15, group: 'limits',
    does: 'How many of the latest events the little timeline shows, on the landing page and on a character page; `0` shows none',
    left_out: '`15`',
  },
  {
    name: 'player_site.limits.recap_chars', type: 'number', integer: true, min: 1, default: 500, group: 'limits',
    does: 'How many characters of the latest session\'s recap the landing page shows before it stops at a word and adds "…"',
    left_out: '`500`',
  },
  {
    name: 'player_site.limits.card_excerpt_chars', type: 'number', integer: true, min: 1, default: 200, group: 'limits',
    does: 'How many characters of a note\'s opening the pop-up preview card shows',
    left_out: '`200`',
  },
  {
    name: 'player_site.limits.card_fact_chars', type: 'number', integer: true, min: 1, default: 120, group: 'limits',
    does: 'How many characters one fact on a preview card shows',
    left_out: '`120`',
  },
  {
    name: 'player_site.limits.card_title_chars', type: 'number', integer: true, min: 1, default: 120, group: 'limits',
    does: "How many characters of a note's name a preview card shows",
    left_out: '`120`',
  },
  {
    name: 'player_site.limits.card_facts', type: 'number', integer: true, min: 0, default: 3, group: 'limits',
    does: 'How many facts a preview card lists; `0` shows none',
    left_out: '`3`',
  },
  {
    name: 'player_site.limits.list_goals', type: 'number', integer: true, min: 0, default: 3, group: 'limits',
    does: "How many goals a faction's card on the factions page lists; `0` shows none",
    left_out: '`3`',
  },
  {
    name: 'player_site.limits.list_relationships', type: 'number', integer: true, min: 0, default: 4, group: 'limits',
    does: "How many relationships a faction's card on the factions page lists; `0` shows none",
    left_out: '`4`',
  },

  // Words the GM never wants on the player site: going online stops on one (the leak gate)
  {
    name: 'player_site.never_show', type: 'list', same: 'phrase', of: 'words or phrases', default: [], guards: true, group: 'published',
    does: 'Words or phrases that must never reach players: a name, a twist, a word from your prep. The build does not remove them; `deploy` stops when the finished player site holds one (any case, as a whole word, or its plural written with a capital), names the page, and `leaks check` lists them. A finding you mean to keep is accepted like any other (`leaks accept`)',
    left_out: 'None',
  },

  // Withheld notes: the words a link to one prints in place of its name
  { name: 'player_site.withheld_words', type: 'map', container: true },
  {
    name: 'player_site.withheld_words.person', type: 'text', default: 'someone', group: 'published',
    does: 'The word that stands in for the name of a withheld person (a character or an NPC) when a note links to them with no label of their own. It cannot hold `[`, `]` or `|`',
    left_out: '`someone`',
  },
  {
    name: 'player_site.withheld_words.place', type: 'text', default: 'somewhere', group: 'published',
    does: 'The word that stands in for the name of a withheld place. It cannot hold `[`, `]` or `|`',
    left_out: '`somewhere`',
  },
  {
    name: 'player_site.withheld_words.thing', type: 'text', default: 'something', group: 'published',
    does: 'The word that stands in for the name of any other withheld note. It cannot hold `[`, `]` or `|`',
    left_out: '`something`',
  },

  // Lists and pictures
  { name: 'player_site.images', was: [{ name: 'publish.images', in: 'vault' }, { name: 'images', in: 'site' }], type: 'map', container: true, legacyKind: 'map', legacyMerge: 'perKey' },
  {
    name: 'player_site.images.optimize', was: [{ name: 'publish.images.optimize', in: 'vault' }], type: 'switch', default: false, group: 'lists',
    does: 'Shrinks pictures as the site is built, which can cut a picture-heavy site to a fraction of its size',
    left_out: 'Off: pictures are copied as they are',
  },
  {
    name: 'player_site.images.format', was: [{ name: 'publish.images.format', in: 'vault' }], type: 'choice', values: ['webp'], default: 'webp', keepOnFault: true, group: 'lists',
    does: 'The format pictures are converted to. Only `webp` is available; any other is reported, and pictures are left as they are',
    left_out: '`webp`',
  },
  {
    name: 'player_site.images.max_width', was: [{ name: 'publish.images.max_width', in: 'vault' }, { name: 'publish.images.maxWidth', in: 'vault' }], type: 'number', integer: true, min: 0, default: 1600,
 group: 'lists',
    does: 'The widest a shrunk picture may be, in pixels; `0` for no limit',
    left_out: '`1600`',
  },
  {
    name: 'player_site.images.quality', was: [{ name: 'publish.images.quality', in: 'vault' }], type: 'number', min: 0, default: 82, group: 'lists',
    does: 'The quality of shrunk pictures: 0 is the smallest file, 100 the best picture, and anything above 100 counts as 100',
    left_out: '`82`',
  },
  {
    name: 'player_site.lists.banners', was: [{ name: 'publish.banners', in: 'vault' }, { name: 'banners', in: 'site' }], type: 'map', open: true, default: {}, legacyKind: 'map', legacyMerge: 'perKey', group: 'lists',
    shape: "a section's web address, with a picture's path, or with `image`, `link` and `alt`",
    does: "A picture or map at the top of a section's list",
    left_out: "A picture named `_banner` in the section's vault folder is used if there is one",
  },
  { name: 'player_site.lists.locations', was: [{ name: 'publish.locations', in: 'vault' }, { name: 'locations', in: 'site' }], type: 'map', container: true, legacyKind: 'map', legacyMerge: 'perKey' },
  {
    name: 'player_site.lists.locations.group_by', was: [{ name: 'publish.locations.group_by', in: 'vault' }], type: 'any', group: 'lists',
    shape: 'a kind of location, or `false`',
    does: 'Splits the list of locations into one block, under its own heading, for each place of a kind, such as each star system',
    left_out: 'Off, except the `scifi` genre, which groups by `system`',
  },
  {
    name: 'player_site.lists.locations.ungrouped_label', was: [{ name: 'publish.locations.ungrouped_label', in: 'vault' }], type: 'text', group: 'lists',
    does: 'The heading for places that fall in no block',
    left_out: 'A standard heading',
  },

  // Read by nothing: listed so a vault that still has them is told, not left guessing
  { name: 'publish.four_oh_four.style', legacyOnly: true, type: 'any', retired: true },
  { name: 'publish.total_sessions', legacyOnly: true, type: 'any', retired: true },
  { name: 'publish.wrap_up', legacyOnly: true, type: 'any', retired: true },

  // The old container of the two live-play switches; its children are old names above
  { name: 'publish.backend', legacyOnly: true, type: 'map', container: true },

  // Tool bookkeeping
  { name: 'publish.setup_progress', legacyOnly: true, type: 'any', state: true, settable: false },
];

// The player site's settings the GM site cannot set for itself: one folder, one address, one host, and the live features
// the GM site never has. The hide.* settings are here too: what players see has one source, so a mark always means
// "hidden from players". So are the Story page switches: the GM page shows what the player page does.
const NOT_PER_SITE = new Set(['player_site.publish', 'player_site.folder', 'player_site.url', 'player_site.host',
  'player_site.output', 'player_site.cloudflare_project', 'player_site.keep',
  'player_site.hide.folders', 'player_site.hide.sections', 'player_site.hide.fields', 'player_site.hide.callouts',
  'player_site.hide.drafts', 'player_site.hide.field_exceptions', 'player_site.hide.declined', 'player_site.never_show',
  'player_site.features.live_stats', 'player_site.features.inbox', 'player_site.story.moments',
  'player_site.story.pictures', 'player_site.story.scene_pictures', 'player_site.credit']);
// A twin that does not inherit when unset: the player site's build steps never run for the GM site.
const GM_OWN_DEFAULT = { 'player_site.before_build': [], 'player_site.after_build': [] };
// What a twin does not copy: it has no old names, no default of its own (unset, it takes the player site's value), and
// is never a hiding setting of its own; `stepsFrom` stays with the player site so the package.json steps move once.
const TWIN_DROPS = ['was', 'legacyKind', 'legacyMerge', 'siteFallback', 'onWhenSet', 'default', 'left_out', 'guards', 'stopOnFault', 'check', 'stepsFrom'];
function twinOf(e) {
  const t = { ...e, name: e.name.replace(/^player_site\./, 'gm_site.'), twinOf: e.name, group: 'gm-twin' };
  for (const k of TWIN_DROPS) delete t[k];
  if (Object.prototype.hasOwnProperty.call(GM_OWN_DEFAULT, e.name)) t.gmDefault = GM_OWN_DEFAULT[e.name];
  return t;
}
for (const e of REGISTRY.slice()) {
  if (e.name.startsWith('player_site.') && !e.legacyOnly && !e.retired && !NOT_PER_SITE.has(e.name)) REGISTRY.push(twinOf(e));
}

const BY_NAME = new Map(REGISTRY.map((e) => [e.name, e]));

const entry = (name) => BY_NAME.get(name);
const names = () => REGISTRY.map((e) => e.name);

// Where the old file (_meta/vault-config.md) holds a setting: its first 'vault' old name, or its own
// name for an entry that exists only there. null for a setting the old file never had.
const legacyNameOf = (e) => (e.legacyOnly ? e.name : ((e.was || []).find((w) => w.in === 'vault') || {}).name || null);

// The key of the site's vault.config.json that holds a setting, or null.
const siteKeyOf = (e) => (e.legacyKind ? ((e.was || []).find((w) => w.in === 'site') || {}).name || null : null);

// The settings that are also keys of the site folder's file, read from there while the vault sets none:
// [{ key: 'siteUrl', name: 'player_site.url' }, ...].
const siteFolderKeys = () => REGISTRY.filter((e) => e.siteFallback).map((e) => ({ key: siteKeyOf(e), name: e.name }));

// A setting by its new name or by a name the old vault file gave it; { entry, old } where `old` says which.
const BY_OLD_NAME = new Map(REGISTRY.flatMap((e) => (e.was || []).filter((w) => w.in === 'vault').map((w) => [w.name, e])));
function resolve(name) {
  if (BY_NAME.has(name)) return { entry: BY_NAME.get(name), old: false };
  if (BY_OLD_NAME.has(name)) return { entry: BY_OLD_NAME.get(name), old: true };
  return null;
}

module.exports = { REGISTRY, NOT_PER_SITE, entry, names, GROUPS, legacyNameOf, siteKeyOf, siteFolderKeys, resolve };
