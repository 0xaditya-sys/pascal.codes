// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
export const appearanceCss = String.raw`
:root[data-accent=forest] { --light-accent:#416b32; --dark-accent:#a5d995; }
:root[data-accent=teal] { --light-accent:#00736d; --dark-accent:#71d7c9; }
:root[data-accent=blue] { --light-accent:#245fbe; --dark-accent:#91baff; }
:root[data-accent=violet] { --light-accent:#7142ac; --dark-accent:#c6a6ff; }
:root[data-accent=rose] { --light-accent:#ac365e; --dark-accent:#ff9fbb; }
:root[data-accent=amber] { --light-accent:#93550b; --dark-accent:#ffc273; }
:root[data-accent] {
	color-scheme:dark; --bg:#191b19; --ink:#f0f3ef; --dim:#a5afa3; --side:#202320; --panel:#242724; --line:#393f39;
	--accent:var(--dark-accent); --mint:var(--accent); --teal:var(--accent); --muted:var(--dim);
	--tint:color-mix(in srgb,var(--accent) 12%,transparent); --danger:#ffaea6;
	font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif; color:var(--ink); background:var(--bg);
}
:root.light[data-accent] {
	color-scheme:light; --bg:#fafbf8; --ink:#202c1d; --dim:#637060; --side:#eff1ed; --panel:#fff; --line:#d9ded6;
	--accent:var(--light-accent); --danger:#a13328;
}
[data-accent] :focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
[data-accent] body { color:var(--ink); background:var(--bg); }
[data-accent] :is(input,textarea,select,dialog,button) { color:var(--ink); border-color:var(--line); }
[data-accent] :is(input,select,dialog) { background:var(--panel); }
[data-accent] :is(button.primary,#submit,#import) { background:var(--accent); color:var(--bg); border-color:transparent; }
[data-accent] :is(.muted,small,p,label,output,.status,#speechStatus,h2) { color:var(--dim); }
[data-accent] strong { color:var(--ink); }
[data-accent] :is(#message,.bad,#removeAccount summary) { color:var(--danger); }
[data-accent] a { color:var(--accent); }
[data-accent] :is(aside,header,.bar) { background:var(--side); border-color:var(--line); }
[data-accent] .brand small,[data-accent] .logo span { color:var(--accent); }
[data-accent] :is(#new,#fresh,#threads button[aria-current=true],#spaces button.active,button:not(.primary):enabled:hover,.launchAgent:hover) { background:var(--tint); color:var(--ink); }
[data-accent] :is(#compose,#inputBox,#composer) { background:var(--panel); border:1px solid var(--line); border-radius:17px; box-shadow:0 0 0 8px var(--side); }
[data-accent] :is(#compose,#inputBox,#composer):focus-within { border-color:var(--accent); }
[data-accent] :is(#voiceTools,#voiceTools select,.outline) { border-color:var(--line); }
[data-accent] :is(#voiceTools select,#heard,.jobs,#code,#transfer textarea,#syncCenter textarea,.entry pre,dialog pre) { background:var(--side); color:var(--ink); }
[data-accent] :is(.entry,.item,article.user,#syncTurns details,#collision) { background:var(--panel); border-color:var(--line); }
[data-accent] dialog pre.after,[data-accent] #notice:not(.error) { color:var(--ink); background:var(--tint); }
[data-accent] :is(#open,#account,#title,#tabs button) { color:var(--ink); }
[data-accent] #tabs [aria-pressed=true] { color:var(--accent); box-shadow:0 2px var(--accent); }
[data-accent] .bar,[data-accent] header { border-bottom:1px solid var(--line); gap:8px; }
[data-accent] :is(#title,#heading,#rev) { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
[data-accent] .look-picker { display:inline-flex; align-items:center; gap:4px; background:var(--panel); border:1px solid var(--line); border-radius:11px; margin-left:auto; padding:3px; flex:none; }
[data-accent] .look-picker::before { content:''; width:11px; height:11px; border-radius:50%; background:var(--accent); margin-left:6px; }
[data-accent] .look-picker select { font:inherit; font-size:13px; color:var(--ink); border:0; background:var(--panel); border-radius:7px; padding:4px; width:auto; margin:0; cursor:pointer; min-height:28px; }
[data-accent] .look-picker select+select { border-left:1px solid var(--line); }
[data-accent] h1 { font-weight:510; letter-spacing:-.035em; line-height:1.27; }
[data-accent] h1 span { color:var(--dim); display:block; font-weight:425; }
[data-accent] .status { margin-left:0; }
[data-accent] #start .logo { width:50px; height:50px; }
[data-accent] #start .row { margin-top:12px; }
[data-accent] #composer { margin-bottom:16px; }
[data-accent] #open,[data-accent] #blankDraft { border-radius:24px; }
[data-accent] #blankDraft { border-style:dashed; margin-top:22px; }
[data-accent] #menu { border:0; }

[data-accent] .codenith-mark { width:24px; height:27px; color:var(--accent); flex:none; vertical-align:middle; }
[data-accent] :is(#home,#start)>.codenith-mark { width:48px; height:54px; display:block; margin:0 auto 16px; }
[data-accent] #start h1 { margin-top:0; }
[data-accent] aside { border-right:1px solid var(--line); }
[data-accent] aside .logo, [data-accent] aside .brand { font-weight:650; letter-spacing:-.45px; font-size:18px; }
[data-accent] #home { padding-top:clamp(32px,10vh,130px); }
[data-accent] #compose #create { border:1px solid var(--line); border-radius:50%; }
[data-accent] #compose #target { border:0; color:var(--dim); }
[data-accent] #compose button svg { color:inherit; }
[data-accent] .item { padding-inline:12px; }
[data-accent] textarea:not(#prompt):not(#paste):not(#draft) { background:var(--panel); }
[data-accent] :is(#new,#fresh,#mobileOpen,#settingsButton,.launchAgent,#threads button) { border-color:transparent; }
[data-accent] button:not(.primary):enabled:hover { background:var(--tint); }
[data-accent] :is(.bar,header) .look-picker { box-shadow:0 1px 3px #00000006; }
@media(max-height:610px){[data-accent] :is(#home,#start)>.codenith-mark { display:none; }}
@media(max-width:720px){
	[data-accent] .status { display:none; }
	[data-accent] .bar { padding-inline:6px; gap:4px; flex-wrap:wrap; }
	[data-accent] #rev { display:none; }
	[data-accent] .look-picker select { font-size:12px; padding:4px 1px; min-height:32px; }
	[data-accent] #composer { margin-bottom:9px; }
}
@media(forced-colors:active){[data-accent] :focus-visible { outline:2px solid Highlight; }}
`;

export const appearanceControls = String.raw`<div class="look-picker" role="group" aria-label="Appearance"><select id="uiMode" aria-label="Color mode"><option value="auto">System</option><option value="light">Light</option><option value="dark">Dark</option></select><select id="uiAccent" aria-label="Accent color"><option value="forest">Forest</option><option value="teal">Teal</option><option value="blue">Blue</option><option value="violet">Violet</option><option value="rose">Rose</option><option value="amber">Amber</option></select></div>`;

export const appearanceScript = String.raw`(() => {
	const root = document.documentElement;
	const mode = document.getElementById('uiMode');
	const accent = document.getElementById('uiAccent');
	const system = matchMedia('(prefers-color-scheme: light)');
	const preferenceKey = 'codenith.appearance.browser.v1';
	function apply() {
		root.classList.toggle('light', mode.value === 'light' || (mode.value === 'auto' && system.matches));
		root.dataset.accent = accent.value;
	}
	function restore(value) {
		const [shade, color] = (value || '').split('/');
		mode.value = [...mode.options].some(option => option.value === shade) ? shade : 'auto';
		accent.value = [...accent.options].some(option => option.value === color) ? color : 'forest';
		apply();
	}
	function save() {
		apply();
		try { localStorage.setItem(preferenceKey, mode.value + '/' + accent.value); } catch {}
	}
	try { restore(localStorage.getItem(preferenceKey)); } catch { restore(''); }
	mode.onchange = accent.onchange = save;
	system.addEventListener('change', apply);
	window.addEventListener('storage', event => {
		if (event.key === preferenceKey) { restore(event.newValue); }
	});
})();
`;

export const workspaceMark = String.raw`<svg class="codenith-mark" aria-hidden="true" viewBox="0 0 40 44"><g fill="currentColor" stroke="none"><path d="M4 12 20 2l16 10-8 5-8-5-8 5z"/><path opacity=".8" d="M3 14 11 19v9l-8 5z"/><path opacity=".55" d="m5 35 8-5 7 4 8-5 8 5-16 9z"/><path opacity=".9" d="m15 22 7-5 8 5-8 5z"/></g></svg>`;
