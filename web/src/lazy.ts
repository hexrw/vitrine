// Chunks loaded on demand from inside other lazy pages. Their import() calls live here, in the
// first-load graph, so the bundler keeps the modules they share with the first load in it
// instead of splitting the first load into many small chunks.
export const loadMarkdown = () => import('@/features/session/insights/markdown');
export const loadDiffViewer = () => import('@/features/session/insights/diff-viewer');
/** A long-living session's Memory block, for a session that has one. */
export const loadLongBlock = () => import('@/features/session/long-block');
/** What the runs of a routine share, for one that keeps a memory. */
export const loadRoutineMemory = () => import('@/features/routines/routine-memory');
export const loadArrange = () => import('@/features/session/arrange');
export const loadSpendChart = () => import('@/features/usage/spend-chart');
export const loadNewSessionDialog = () => import('@/features/terminal/new-session-dialog');
/** A session's terminal with xterm, for a page that shows one (features/terminal/late-terminal.tsx). */
export const loadTerminalView = () => import('@/features/terminal/terminal-view');
export const loadSlotPanel = () => import('@/features/terminal/slot-panel');
export const loadActivityPanel = () => import('@/features/activity/activity-panel');
export const loadChatView = () => import('@/features/chat/chat-view');
/** The card of a request the server holds, where a page shows one (features/chat/held-request.tsx). */
export const loadRequestCard = () => import('@/features/chat/request-card');
/** The Sessions page's home pane, shown while no session is open. */
export const loadHomePane = () => import('@/features/terminal/home-pane');
export const loadQuestionRich = () => import('@/features/answers/question-rich');
/** Settings' Remote access: the Mac's address with its QR code, and the QR generator. */
export const loadRemoteAddress = () => import('@/features/settings/remote-address');
/** The chat box's saved prompts: the picker and the save dialog, loaded when first opened. */
export const loadSavedPrompts = () => import('@/features/conversation/saved-prompts');
/** What the microphone button's run does now, over the button. */
export const loadVoicePanel = () => import('@/features/voice/voice-panel');
/** What a card of the map shows live: the chat's rows come with it. */
export const loadMapPreview = () => import('@/features/map/map-preview');
/** The chosen session's message box on the map, and the card of what it asks. */
export const loadMapFront = () => import('@/features/map/map-front');
/** One session of the map in a sheet, on a phone. */
export const loadMapSheet = () => import('@/features/map/map-sheet');
/** One text to the sessions chosen on the map. */
export const loadMapSeveral = () => import('@/features/map/map-several');
