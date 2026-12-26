// The app's own page: shown while the server does not answer. The app looks for the server by itself
// and puts its page here when it answers (wait_for_server in src-tauri/src/main.rs).
const { invoke } = window.__TAURI__.core;
const at = (id) => document.getElementById(id);
const say = (text) => {
  at('said').textContent = text;
};

/** Looks for the server now. When it answers, its page takes this one's place. */
async function look() {
  const { address, installed } = await invoke('retry');
  at('address').textContent = address;
  at('installed').hidden = !installed;
  at('missing').hidden = installed;
}

for (const button of document.querySelectorAll('.again')) {
  button.addEventListener('click', async () => {
    say('Looking for Vitrine…');
    button.disabled = true;
    await look();
    button.disabled = false;
    say('Still no answer.');
  });
}

at('start').addEventListener('click', async () => {
  at('start').disabled = true;
  say('Starting Vitrine…');
  try {
    await invoke('start_service');
  } catch (reason) {
    say(`It did not start. ${reason} To see what is wrong, run vitrine doctor in a terminal.`);
    at('start').disabled = false;
    return;
  }
  // It takes a few seconds. After longer than that, the person may want to press it again.
  setTimeout(() => {
    at('start').disabled = false;
    say('Vitrine still does not answer. To see what is wrong, run vitrine doctor in a terminal.');
  }, 25_000);
});

at('copy').addEventListener('click', () => {
  getSelection().selectAllChildren(at('commands'));
  say(document.execCommand('copy') ? 'Copied.' : 'Select the commands and copy them.');
});

look();
