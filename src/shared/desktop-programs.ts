// The programs the desktop app can open a session's folder in, by the ids the settings
// `editorProgram` and `terminalProgram` keep (docs/desktop.md, "Opening a session's folder"). How
// each is found and started is the app's (desktop/src-tauri/src/system/programs.rs), in the same
// order; tests/desktop-programs.test.ts holds the two together.

export interface DesktopProgram {
  id: string;
  name: string;
}

/** The settings' default: no program of its own chosen. */
export const FIRST_FOUND = 'auto';

export const EDITORS: readonly DesktopProgram[] = [
  { id: 'vscode', name: 'Visual Studio Code' },
  { id: 'cursor', name: 'Cursor' },
  { id: 'zed', name: 'Zed' },
  { id: 'windsurf', name: 'Windsurf' },
  { id: 'vscodium', name: 'VSCodium' },
  { id: 'vscode-insiders', name: 'Visual Studio Code Insiders' },
  { id: 'sublime', name: 'Sublime Text' },
  { id: 'intellij', name: 'IntelliJ IDEA' },
  { id: 'webstorm', name: 'WebStorm' },
  { id: 'pycharm', name: 'PyCharm' },
  { id: 'goland', name: 'GoLand' },
  { id: 'rustrover', name: 'RustRover' },
  { id: 'phpstorm', name: 'PhpStorm' },
  { id: 'nova', name: 'Nova' },
  { id: 'bbedit', name: 'BBEdit' },
  { id: 'textmate', name: 'TextMate' },
  { id: 'kate', name: 'Kate' },
];

/** The first is the system's own: Terminal on a Mac, the desktop's default on Linux. */
export const TERMINALS: readonly DesktopProgram[] = [
  { id: 'terminal', name: 'Terminal' },
  { id: 'iterm', name: 'iTerm' },
  { id: 'ghostty', name: 'Ghostty' },
  { id: 'warp', name: 'Warp' },
  { id: 'wezterm', name: 'WezTerm' },
  { id: 'kitty', name: 'kitty' },
  { id: 'alacritty', name: 'Alacritty' },
  { id: 'gnome-terminal', name: 'GNOME Terminal' },
  { id: 'gnome-console', name: 'GNOME Console' },
  { id: 'ptyxis', name: 'Ptyxis' },
  { id: 'konsole', name: 'Konsole' },
  { id: 'foot', name: 'foot' },
  { id: 'xfce-terminal', name: 'Xfce Terminal' },
  { id: 'tilix', name: 'Tilix' },
];
