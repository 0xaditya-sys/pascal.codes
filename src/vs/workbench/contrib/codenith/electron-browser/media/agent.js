/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

(() => {
	'use strict';
	const vscode = acquireVsCodeApi();
	const $ = id => document.getElementById(id);
	const send = (type, fields = {}) => vscode.postMessage({ type, ...fields });
	const label = id => $('labels').dataset[id];
	const prompt = $('prompt');
	const iframe = document.querySelector('iframe');
	const address = $('address');
	const history = [];
	const folded = new Set();
	const expanded = new Set();
	const drafts = new Map();
	const revisions = new Map();
	let pointer = -1;
	let state;
	const dock = document.body.classList.contains('dock');
	if (/Mac/.test(navigator.platform)) {
		$('chatActions').querySelector('kbd').textContent = '⌘ ⌥ H';
		$('useFile').querySelector('kbd').textContent = '⌘ L';
		$('editFile').querySelector('kbd').textContent = '⌘ ⌥ K';
	}
	let timer;
	let split = false;
	let submitting = false;

	function node(tag, cls, text) {
		const el = document.createElement(tag);
		if (cls) { el.className = cls; }
		if (text) { el.textContent = text; }
		return el;
	}

	function icon(name, cls) {
		const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		const use = document.createElementNS(el.namespaceURI, 'use');
		use.setAttribute('href', '#' + name);
		el.setAttribute('aria-hidden', 'true');
		if (cls) { el.setAttribute('class', cls); }
		el.append(use);
		return el;
	}

	function button(title, cls, fn, glyph) {
		const el = node('button', cls);
		el.title = title;
		el.setAttribute('aria-label', title);
		if (glyph) { el.append(icon(glyph)); }
		el.addEventListener('click', fn);
		return el;
	}

	function toast(message) {
		$('toast').textContent = message;
		$('toast').hidden = false;
		clearTimeout(timer);
		timer = setTimeout(() => { $('toast').hidden = true; }, 5000);
	}

	function since(time) {
		const mins = Math.max(0, Math.floor((Date.now() - time) / 60000));
		if (mins < 1) { return label('now'); }
		return mins < 60 ? mins + 'm' : mins < 1440 ? Math.floor(mins / 60) + 'h' : Math.floor(mins / 1440) + 'd';
	}

	function showThread(thread, local = false) {
		const item = node('div', 'thread' + (thread.id === state.id ? ' active' : ''));
		const open = button(thread.title, 'row', () => {
			send('thread', { id: thread.id });
			if (narrow()) { document.body.classList.add('collapsed'); }
		});
		const dot = split ? icon('done') : node('span', 'flag');
		dot.classList.toggle('pending', !!(thread.pending || thread.busy));
		dot.classList.toggle('busy', !!thread.busy);
		const info = node('div', 'info');
		info.append(node('span', '', thread.title), node('small', '', thread.busy ? label('working') : thread.last));
		open.append(dot, info, node('time', '', since(thread.when)));
		item.append(open);
		if (!dock && state.trusted && local) { item.append(besideButton(thread.id, thread.title)); }
		if (!thread.busy) {
			item.append(button(label('delete'), 'delete', () => send('delete', { id: thread.id }), 'close'));
		}
		$('threads').append(item);
	}

	let queue = 'all';
	const queues = $('queues').querySelectorAll('button');
	for (const button of queues) {
		button.onclick = () => {
			queue = button.dataset.queue;
			renderThreads();
		};
	}

	$('inbox').onclick = () => {
		$('queues').querySelector(queue === 'review' ? '[data-queue=all]' : '[data-queue=review]').click();
	};
	const foldedTasks = new Set();
	let taskSnapshot = '';
	let chatSnapshot;
	function renderChatTabs() {
		const folder = state.folders.find(item => item.selected) || state.folders.find(item => item.name === state.root);
		const history = state.trusted && folder ? [...folder.threads].sort((a,b) => b.when - a.when) : [];
		const snapshot = JSON.stringify([state.root, state.id, state.title, history.map(t => [t.id,t.title,t.when,t.busy])]);
		if (snapshot === chatSnapshot) { return; }
		chatSnapshot = snapshot;
		const tabs = $('chatTabs'), list = $('chatList');
		tabs.replaceChildren();
		list.replaceChildren();
		const others = history.filter(t => t.id !== state.id);
		const activate = thread => {
			if (thread.id !== state.id) { send('thread', { id:thread.id }); }
			prompt.focus();
		};
		const current = { id:state.id, title:state.title || label('chat') };
		const recent = [current, ...others.slice(0, 3)];
		for (const thread of recent) {
			const tab = button(thread.title, 'chat-tab', () => activate(thread));
			tab.textContent = thread.title;
			tab.setAttribute('aria-pressed', String(thread.id === state.id));
			tabs.append(tab);
		}
		for (const thread of others.slice(0, 4)) {
			const row = button(thread.title, 'past-chat', () => activate(thread));
			row.append(node('span', '', thread.title), node('time', '', thread.busy ? label('working') : since(thread.when)));
			list.append(row);
		}
		$('pastChats').hidden = !!state.id || !others.length;
	}
	$('foldChats').onclick = () => {
		$('chatList').hidden = !$('chatList').hidden;
		$('foldChats').setAttribute('aria-expanded', String(!$('chatList').hidden));
	};
	const actions = $('chatActions');
	const searchChats = $('chatSearch');
	const query = $('chatQuery');
	let searchSerial = 0, searchDelay, resultIndex = 0;
	function requestMatches() {
		const key = String(++searchSerial);
		clearTimeout(searchDelay);
		$('chatResults').replaceChildren();
		$('matchStatus').textContent = label('loading');
		searchDelay = setTimeout(() => {
			if (searchChats.open && state?.trusted && key === String(searchSerial)) {
				send('searchChats', { key, prompt:query.value });
			}
		}, 100);
	}
	function openHistory() {
		if (!state?.trusted || !state.root || document.querySelector('dialog[open]')) { return; }
		actions.hidePopover();
		closeMenu();
		query.value = '';
		searchChats.showModal();
		query.focus();
		requestMatches();
	}
	function selectMatch(index) {
		const rows = Array.from($('chatResults').children);
		if (!rows.length) { query.removeAttribute('aria-activedescendant'); return; }
		resultIndex = (index + rows.length) % rows.length;
		rows.forEach((row,i) => row.setAttribute('aria-selected', String(i === resultIndex)));
		query.setAttribute('aria-activedescendant',rows[resultIndex].id);
		rows[resultIndex].scrollIntoView({block:'nearest'});
	}
	function showMatches(data) {
		if (!searchChats.open || !state?.trusted || data.key !== String(searchSerial)) { return; }
		const list = $('chatResults');
		list.replaceChildren();
		$('matchStatus').textContent = data.matches.length ? String(data.matches.length) + (data.matches.length === 80 ? '+' : '') : label('noMatches');
		for (const hit of data.matches) {
			const row = button(hit.label, 'chat-match', () => {
				searchChats.close();
				document.body.classList.toggle('collapsed', narrow() || state.coding);
				send('revealChat', {id:hit.id, index:hit.index});
			});
			row.id = 'hit-' + list.children.length;
			row.setAttribute('role','option');
			row.append(node('strong','',hit.label), node('small','',hit.description), node('span','',hit.detail));
			list.append(row);
		}
		selectMatch(0);
	}
	query.oninput = requestMatches;
	query.onkeydown = event => {
		if (event.isComposing) { return; }
		if (event.key === 'Enter') { $('chatResults').children[resultIndex]?.click(); }
		else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { selectMatch(resultIndex + (event.key === 'ArrowDown' ? 1 : -1)); }
		else { return; }
		event.preventDefault();
	};
	$('closeSearch').onclick = () => searchChats.close();
	searchChats.onclose = () => {
		clearTimeout(searchDelay);
		searchSerial++;
		query.value = '';
		$('chatResults').replaceChildren();
	};
	$('allChats').onclick = openHistory;
	$('moreChat').onclick = () => {
		if (actions.matches(':popover-open')) { actions.hidePopover(); return; }
		closeMenu();
		const box = $('moreChat').getBoundingClientRect();
		actions.style.right = Math.max(6,innerWidth-box.right) + 'px';
		actions.style.top = (box.bottom+4) + 'px';
		actions.showPopover();
		actions.querySelector('button:not(:disabled)')?.focus();
	};
	actions.ontoggle = () => $('moreChat').setAttribute('aria-expanded',String(actions.matches(':popover-open')));
	actions.onclick = event => {
		const item = event.target.closest('button');
		if (!item || item.disabled) { return; }
		actions.hidePopover();
		if (item.dataset.chat === 'history') { openHistory(); }
		else if (item.dataset.tool) { $(item.dataset.tool).click(); }
		else { send(item.dataset.chat, { id:state.id }); }
	};
	function currentFile(path) {
		state.activeFile = path;
		$('context').hidden = !path || state.files.includes(path);
		$('context').querySelector('span').textContent = path || '';
		$('useFile').disabled = $('editFile').disabled = !path;
		$('useFile').title = path || '';
	}
	document.addEventListener('keydown',event=>{
		if (event.isComposing || !state || document.querySelector('dialog[open]') || !(event.ctrlKey || event.metaKey)) { return; }
		if (event.altKey && event.key.toLowerCase()==='h') { event.preventDefault(); openHistory(); }
		else if (event.key==='.' && !state.busy && !event.altKey && !event.shiftKey) {
			event.preventDefault();
			const order = Object.keys(modes);
			send('mode',{mode:order[(order.indexOf(state.mode)+1)%order.length]});
		} else if (dock && event.altKey && ['ArrowLeft','ArrowRight'].includes(event.key)) {
			const tabs=Array.from($('chatTabs').children);
			if (tabs.length<2) { return; }
			event.preventDefault();
			const selected=tabs.findIndex(tab=>tab.getAttribute('aria-pressed')==='true');
			tabs[(selected+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length].click();
		}
	});

	$('mentionButton').onclick = () => {
		prompt.focus();
		const separator = /\S$/.test(prompt.value.slice(0, prompt.selectionStart)) ? ' ' : '';
		prompt.setRangeText(separator + '@', prompt.selectionStart, prompt.selectionEnd, 'end');
		prompt.dispatchEvent(new Event('input'));
	};
	if (dock) {
		$('collapse').replaceChildren(icon('restore'));
		$('attach').replaceChildren(icon('file'));
		$('submit').querySelector('svg').setAttribute('class','dock-send');
	}
	function renderTaskGroups() {
		const group = state.folders.find(folder => folder.selected || folder.name === state.root);
		const threads = state.trusted && group ? [...group.threads].sort((a,b) => b.when - a.when) : [];
		const signature = JSON.stringify([state.root, state.id, threads]);
		if (signature === taskSnapshot) { return; }
		taskSnapshot = signature;
		const list = $('taskGroups');
		list.replaceChildren();
		for (const [key, entries] of [
			['progress', threads.filter(thread => thread.busy)],
			['readyTask', threads.filter(thread => thread.pending && !thread.busy)],
			['recentTask', threads.filter(thread => !thread.pending && !thread.busy && thread.id !== state.id).slice(0, 5)]
		]) {
			if (!entries.length) { continue; }
			const section = node('details', 'task-group ' + key);
			section.open = !foldedTasks.has(key) && (key !== 'recentTask' || !state.id);
			section.ontoggle = () => {
				if (!section.isConnected) { return; }
				if (section.open) { foldedTasks.delete(key); } else { foldedTasks.add(key); }
			};
			const summary = node('summary', '', label(key) + ' ' + entries.length);
			summary.append(icon('down','tiny'));
			section.append(summary);
			for (const thread of entries) {
				const open = button(thread.title, 'task-entry', () => send('thread', { id: thread.id }));
				open.setAttribute('aria-current', String(thread.id === state.id));
				const info = node('span', 'task-info');
				info.append(node('strong', '', thread.title), node('small', '', thread.busy ? label('working') : thread.last || state.root));
				open.append(key === 'progress' ? node('span', 'progress-dot') : icon(key === 'readyTask' ? 'done' : 'restore'), info);
				section.append(open);
			}
			list.append(section);
		}
	}

	function renderThreads() {
		if (!state) { return; }
		const query = $('filter').value.toLowerCase().trim();
		const ready = thread => thread.pending && !thread.busy;
		const groups = state.folders.map((folder, index) => ({
			name: folder.name, index, selected: folder.selected,
			threads: folder.threads.filter(thread => !query || [folder.name, thread.title, thread.last].join(' ').toLowerCase().includes(query))
		}));
		const matches = groups.flatMap(group => group.threads);
		const pending = matches.filter(ready).length;
		$('reviewCount').textContent = String(pending);
		$('pendingTotal').textContent = pending ? String(pending) : '';
		$('inbox').setAttribute('aria-pressed', String(queue === 'review'));
		$('runningCount').textContent = String(matches.filter(thread => thread.busy).length);
		for (const button of queues) {
			button.setAttribute('aria-pressed', String(button.dataset.queue === queue));
			const count = button.querySelector('span');
			if (count) {
				count.hidden = count.textContent === '0';
				button.setAttribute('aria-label', button.title + ' ' + count.textContent);
			}
		}
		$('section').textContent = queue === 'review' ? label('review') : label('threads');
		$('threads').replaceChildren();
		const filtered = !!query || queue !== 'all';
		$('open').hidden = filtered;
		const include = thread => queue === 'review' ? ready(thread) : queue === 'running' ? thread.busy : true;
		if (split && queue === 'all') {
			matches.sort((a, b) => Number(ready(b)) - Number(ready(a)) || b.when - a.when).forEach(thread => showThread(thread, groups.some(group => group.selected && group.threads.includes(thread))));
		} else {
			for (const folder of groups) {
				const threads = folder.threads.filter(include);
				if (filtered && !threads.length) { continue; }
				const key = queue + ':' + folder.index;
				const collapsed = !query && folded.has(key);
				const group = button(folder.name, 'folder' + (collapsed ? ' folded' : ''), () => {
					if (collapsed) { folded.delete(key); } else { folded.add(key); }
					renderThreads();
				}, 'folder');
				group.disabled = !!query;
				group.append(node('span', '', folder.name), icon('down', 'tiny'));
				group.setAttribute('aria-expanded', String(!collapsed));
				$('threads').append(group);
				if (!collapsed) { threads.sort((a, b) => b.when - a.when).forEach(thread => showThread(thread, folder.selected)); }
			}
		}
		if (filtered && !$('threads').childElementCount) { $('threads').append(node('div', 'quiet', label('noMatches'))); }
	}

	function renderChange(edit, index) {
		const action = (name, extra) => send(name, { id: state.id, index, path: edit.path, version: edit.version, ...extra });
		const row = node('div', 'change');
		const review = button(label('reviewFile') + ' ' + edit.path, 'file-name', () => action('review'), 'file');
		review.append(node('span', '', edit.path), node('span', 'plus', '+' + edit.added), node('span', 'minus', '−' + edit.removed));
		row.append(review);
		if (!dock && (!edit.recovery || edit.recovery === 'ready' || edit.recovery === 'changed')) {
			row.append(button(label('diff') + ' ' + edit.path, 'inspect-change', () => action('panelDiff'), 'panel'));
		}
		if (edit.vote) { row.append(node('span', 'recovery-note', edit.vote === 'approve' ? 'Approved on web · confirm locally' : 'Changes requested')); }
		if (edit.recovery && edit.recovery !== 'ready') {
			review.disabled = edit.recovery !== 'changed';
			if (edit.state === 'pending' && edit.recovery === 'changed') {
				const resolve = button(label('resolve'), 'resolve', () => action('resolve'));
				resolve.textContent = label('resolve');
				resolve.disabled = state.busy || state.mode !== 'agent';
				row.append(resolve);
			}
			if (edit.recovery !== 'checking') {
				row.append(button(label('recheck'), 'restore', () => action('recheck'), 'reload'));
			}
			if (edit.state === 'pending') { row.append(button(label('reject'), 'reject', () => action('reject'), 'close')); }
			const group = node('div', 'proposal');
			group.append(row, node('div', 'recovery-note', label(edit.recovery)));
			return group;
		}
		if (edit.state === 'pending') {
			const hunks = edit.hunks || [];
			const apply = button(label(hunks.length ? 'applySelected' : 'apply'), 'accept', () => action('apply'), 'check');
			row.append(apply, button(label('reject'), 'reject', () => action('reject'), 'close'));
			if (hunks.length) {
				const selected = hunks.filter(h => h.chosen).length;
				apply.disabled = !selected;
				const key = JSON.stringify([state.id, index, edit.path]);
				const group = node('div', 'proposal');
				const details = node('details', 'hunks');
				details.open = expanded.has(key);
				details.addEventListener('toggle', () => {
					if (!details.isConnected) { return; }
					if (details.open) { expanded.add(key); } else { expanded.delete(key); }
				});
				details.append(node('summary', '', label('hunks') + ' · ' + selected + '/' + hunks.length + ' ' + label('selected')));
				for (const [hunk, item] of hunks.entries()) {
					const option = node('label', 'hunk');
					const checkbox = node('input');
					checkbox.type = 'checkbox';
					checkbox.checked = item.chosen;
					checkbox.addEventListener('change', () => action('chooseHunk', { hunk, chosen: checkbox.checked }));
					const body = node('span', '', label('line') + ' ' + item.line);
					if (item.removed) { body.append(node('code', 'minus', '− ' + item.removed)); }
					if (item.added) { body.append(node('code', 'plus', '+ ' + item.added)); }
					option.append(checkbox, body);
					details.append(option);
				}
				if (selected < hunks.length) { details.append(node('small', '', label('applySelected'))); }
				group.append(row, details);
				return group;
			}
		} else {
			row.append(node('small', '', label(edit.state)));
			if (edit.state === 'applied' && !state.busy) {
				row.append(button(label('restore') + ' ' + edit.path, 'restore', () => action('restore'), 'restore'));
			}
		}
		return row;
	}

	function renderPlan(turn, index, section) {
		const key = state.id + '/' + index;
		const bar = node('div', 'check-buttons');
		const action = (title, fn) => {
			const control = button(title, 'rerun', fn);
			control.append(node('span', '', title));
			bar.append(control);
		};
		const redraw = () => render(state);
		if (revisions.has(key)) {
			const editor = node('textarea', 'plan-editor');
			editor.value = revisions.get(key);
			editor.maxLength = 12000;
			editor.setAttribute('aria-label', label('editPlan'));
			editor.addEventListener('input', () => revisions.set(key, editor.value));
			section.append(editor);
			action(label('savePlan'), () => {
				if (!editor.value.trim() || editor.value.length > editor.maxLength) { editor.focus(); return; }
				revisions.delete(key);
				send('revisePlan', { id: state.id, index, prompt: editor.value });
			});
			action(label('cancelPlan'), () => { revisions.delete(key); redraw(); });
		} else {
			action(label('editPlan'), () => {
				revisions.set(key, turn.answer);
				redraw();
				$('conversation').querySelectorAll('.turn')[index]?.querySelector('.plan-editor')?.focus();
			});
			action(label('usePlan'), () => {
				const text = label('planPrefix') + '\n\n' + turn.answer;
				prompt.value = prompt.value.trim() ? prompt.value + '\n\n' + text : text;
				send('cloudDraft', { id: state.id, prompt: prompt.value });
				send('mode', { mode: 'agent' });
				resize();
				prompt.focus();
			});
		}
		section.append(bar);
	}

	function renderCheck(turn, index, section) {
		if (turn.check) {
			const check = turn.check;
			const passed = check.exitCode === 0;
			const details = node('details', 'check-output' + (passed ? '' : ' failed'));
			const key = JSON.stringify([state.id, index, 'log', check.command]);
			details.open = expanded.has(key) !== !passed;
			details.ontoggle = () => {
				if (!details.isConnected) { return; }
				if (details.open === passed) { expanded.add(key); } else { expanded.delete(key); }
			};
			const summary = node('summary', '', label(check.isolated ? 'isolatedLog' : 'localLog'));
			summary.append(node('span', '', label(passed ? 'passed' : 'failed') + (check.exitCode === null ? '' : ' · ' + check.exitCode)));
			details.append(summary, node('pre', '', check.output));
			section.append(details);
		}
		const command = turn.check?.command || turn.recommendation;
		if (!command || !['agent', 'debug'].includes(state.mode) || state.busy) { return; }
		const actions = node('div', 'check-buttons');
		const caption = turn.check ? label('retry') : label('test') + ' · ' + command;
		const run = button(command, 'rerun', () => send(turn.check?.isolated ? 'isolate' : 'verify', { command }), 'terminal');
		run.append(node('span', '', caption));
		actions.append(run);
		if (turn.check && turn.check.exitCode !== 0) {
			const diagnose = button(label('diagnose'), 'diagnose', () => send('diagnose', { id: state.id, index }), 'model');
			diagnose.append(node('span', '', label('diagnose')));
			actions.append(diagnose);
			if (state.mode === 'agent' && !turn.check.trial) {
				const repair = button(label('repair'), 'repair rerun', () => send('repair', { id: state.id, index }), 'model');
				repair.append(node('span', '', label('repair')));
				actions.append(repair);
			}
		}
		if (turn.check?.exitCode === 0) {
			const review = button(label('reviewGit'), 'rerun', () => send('reviewGit'), 'file');
			review.append(node('span', '', label('reviewGit')));
			actions.append(review);
		}
		section.append(actions);
	}

	const assignments = $('assignments');
	const toolLabel = $('mcp').title;
	$('mcp').onclick = () => send(state.toolRunning ? 'cancelTool' : 'mcp');
	const goal = $('goal');
	function chooseAssignmentMode(auto) {
		$('manualMode').setAttribute('aria-pressed', String(!auto));
		$('autoMode').setAttribute('aria-pressed', String(auto));
		$('manualTasks').hidden = auto;
		$('autoTasks').hidden = !auto;
		(auto ? goal : assignments.querySelector('textarea'))?.focus();
	}
	$('manualMode').onclick = () => chooseAssignmentMode(false);
	$('compare').onclick = () => send('compare', { id: state.id, prompt: $('autoTasks').hidden ? prompt.value : goal.value });
	$('autoMode').onclick = () => chooseAssignmentMode(true);
	goal.oninput = updateAssignments;
	$('autoDispatch').onclick = () => send('autoDelegate', { id: state.id, prompt: goal.value.trim(), researchOnly: $('researchOnly').checked });
	function updateAssignments() {
		$('compare').disabled = state.slots !== 3 || state.busy;
		$('autoMode').disabled = state.slots !== 3;
		$('localGoal').hidden = !state.offline;
		$('autoDispatch').disabled = state.busy || state.slots !== 3 || !goal.value.trim();
		const rows = [...assignments.children];
		$('addWorker').disabled = rows.length >= state.slots;
		const filled = rows.filter(row => row.querySelector('textarea').value.trim()).length;
		$('dispatch').disabled = !filled || filled > state.slots || state.busy;
	}
	function addAssignment(readOnly = false) {
		const row = node('div', 'assignment');
		const select = node('select');
		select.setAttribute('aria-label', label('role'));
		for (const role of ['implement', 'research']) {
			const option = node('option', '', label(role));
			option.value = role;
			select.append(option);
		}
		select.value = readOnly ? 'research' : 'implement';
		const text = node('textarea');
		text.maxLength = 4000;
		text.rows = 2;
		text.placeholder = label('assignment');
		text.setAttribute('aria-label', text.placeholder);
		text.oninput = updateAssignments;
		row.append(select, text, button(label('remove'), 'remove-task', () => {
			row.remove();
			if (!assignments.children.length) { addAssignment(); }
			updateAssignments();
		}, 'close'));
		assignments.append(row);
		updateAssignments();
		return text;
	}
	function hideAssignments(clear = false) {
		$('parallel').setAttribute('aria-expanded', 'false');
		$('assign').hidden = true;
		if (clear) {
			assignments.replaceChildren();
			goal.value = '';
			chooseAssignmentMode(false);
		}
	}
	$('parallel').onclick = () => {
		if (!$('assign').hidden) { hideAssignments(); return; }
		$('assign').hidden = false;
		$('parallel').setAttribute('aria-expanded', 'true');
		if (!assignments.children.length) {
			addAssignment();
			if (state.slots > 1) { addAssignment(true); }
		}
		chooseAssignmentMode(!$('autoTasks').hidden && state.slots === 3);
	};
	$('dismiss').onclick = () => hideAssignments();
	$('addWorker').onclick = () => addAssignment().focus();
	$('dispatch').onclick = () => {
		const rows = [...assignments.children].map(row => ({
			prompt: row.querySelector('textarea').value.trim(), readOnly: row.querySelector('select').value === 'research'
		})).filter(item => item.prompt);
		send('delegate', { assignments: rows, id: state.id });
	};
	$('returnResult').onclick = () => send('returnResult', { id: state.id });
	function besideButton(id, title) {
		const open = state.panels?.some(panel => panel.id === id);
		const control = button(label(open ? 'unpin' : 'beside') + ' · ' + title, 'beside', () => {
			if (split) { switchPreview(false); }
			send('beside', { id });
			if (window.innerWidth <= 960) { document.body.classList.add('collapsed'); }
		}, 'panel');
		control.setAttribute('aria-pressed', String(!!open));
		return control;
	}

	/** Keep each draft and scroll position intact during progress updates. */
	const panels = new Map();
	function renderPanels() {
		const items = !dock && state.trusted ? state.panels || [] : [];
		const container = $('companions');
		if (items.length && !panels.size && window.innerWidth <= 960) { document.body.classList.add('collapsed'); }
		document.body.classList.toggle('paired', !!items.length);
		container.hidden = !items.length;
		$('newBeside').hidden = dock || !state.id || !state.trusted || items.length === 2;
		for (const [id, card] of panels) {
			if (!items.some(item => item.id === id)) {
				card.remove();
				panels.delete(id);
			}
		}
		for (const item of items) {
			const id = item.id;
			let card = panels.get(id);
			if (!card) {
				card = node('article', 'companion');
				const head = node('div', 'side-head');
				head.append(node('strong', '', item.title), button(label('unpin'), 'close-side', () => send('beside', { id }), 'close'));
				const scroll = node('div', 'side-history');
				scroll.tabIndex = 0;
				const edit = node('textarea', 'side-draft');
				edit.rows = 2;
				edit.placeholder = label('sideDraft');
				edit.setAttribute('aria-label', edit.placeholder + ' · ' + item.title);
				edit.value = item.draft ?? drafts.get(id) ?? '';
				edit.oninput = () => {
					drafts.set(id, edit.value);
					send('cloudDraft', { id, prompt: edit.value });
				};
				const activate = button(label('activate'), 'activate', () => send('thread', { id }), 'arrow');
				activate.append(node('span', '', label('activate')));
				card.append(head, scroll, edit, activate);
				container.append(card);
				panels.set(id, card);
			}
			card.classList.toggle('live', item.busy);
			const scroll = card.querySelector('.side-history');
			const follow = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 40;
			const offset = scroll.scrollTop;
			scroll.replaceChildren();
			if (item.omitted) { scroll.append(node('small', '', label('older') + ' · ' + item.omitted)); }
			for (const turn of item.turns) {
				const entry = node('section', 'side-turn');
				entry.append(node('p', 'side-question', turn.prompt));
				if (turn.checkpoint) { entry.append(node('strong', '', turn.checkpoint)); }
				if (turn.step) { entry.append(node('small', '', turn.step)); }
				if (turn.answer) { entry.append(node('p', 'side-response', turn.answer)); }
				if (turn.draft) { entry.append(node('pre', 'side-stream', turn.draft)); }
				for (const change of turn.edits) {
					entry.append(node('small', '', change.path + ' · ' + label(change.state === 'pending' ? 'review' : change.state)));
				}
				scroll.append(entry);
			}
			scroll.scrollTop = follow ? scroll.scrollHeight : offset;
		}
	}

	$('parent').onclick = () => send('thread', { id: state.parentId });
	$('newBeside').onclick = () => {
		if (split) { switchPreview(false); }
		send('beside', { id: state.id });
	};
	$('plugins').onclick = () => $('skills').click();
	$('stayLocal').onclick = () => {
		$('workLocations').hidePopover();
		prompt.focus();
	};
	$('startParallel').onclick = () => {
		$('workLocations').hidePopover();
		if (!$('assign').hidden || $('parallel').disabled || $('parallel').hidden) { return; }
		if (!assignments.children.length) {
			const task = addAssignment();
			if (prompt.value.length <= task.maxLength) { task.value = prompt.value; }
			updateAssignments();
		}
		$('parallel').click();
		chooseAssignmentMode(false);
	};
	$('stopGroup').onclick = () => send('stopGroup', { id: state.id });
	$('monitorToggle').onclick = () => {
		$('workers').hidden = !$('workers').hidden;
		$('monitorToggle').setAttribute('aria-expanded', String(!$('workers').hidden));
	};

	function renderWorkers() {
		const workers = state.trusted ? state.workers : [];
		const active = workers.filter(item => item.busy);
		$('monitor').hidden = !workers.length;
		$('parent').hidden = !state.parentId;
		$('monitorToggle').querySelector('span').textContent = label('monitor') + ' · ' + active.length + '/' + workers.length + ' ' + label('running');
		$('stopGroup').hidden = !active.some(item => item.parentId === state.id);
		$('workers').replaceChildren();
		for (const worker of workers) {
			const item = node('div', 'worker');
			const open = button(worker.title, 'worker-open', () => send('thread', { id: worker.id }));
			const status = worker.busy ? 'working' : worker.pending ? 'review' : worker.outcome || (worker.summary ? 'completed' : 'stopped');
			const info = node('span', 'worker-info');
			const progress = [label(status), worker.count + ' ' + label('steps')];
			if (worker.usage) { progress.push(worker.usage.used + '/' + worker.usage.limit + ' ' + label('calls')); }
			if (worker.pending) { progress.push(worker.pending + ' ' + label('files')); }
			info.append(node('span', '', worker.title), node('small', '', progress.join(' · ')));
			const detail = worker.busy ? worker.step : worker.summary;
			if (detail) { info.append(node('small', '', detail)); }
			open.title = [worker.title, ...progress, detail].filter(Boolean).join('\n');
			open.append(node('span', 'flag ' + status + (worker.busy ? ' busy' : '')), info);
			item.append(open);
			if (!dock && state.id !== worker.id) { item.append(besideButton(worker.id, worker.title)); }
			if (worker.busy) { item.append(button(label('stopWorker'), 'worker-stop', () => send('stopWorker', { id: worker.id }), 'stop')); }
			$('workers').append(item);
		}
		$('parallel').disabled = state.busy || !state.trusted || !state.root || !state.slots;
		$('parallel').hidden = state.mode !== 'agent';
		$('startParallel').hidden = $('parallel').hidden;
		$('startParallel').disabled = $('parallel').disabled;
		if ($('parallel').disabled || $('parallel').hidden) { hideAssignments(); }
		$('returnResult').hidden = !state.parentId || state.busy || !state.trusted;
		updateAssignments();
	}

	const timelineTabs = $('timelineTabs').querySelectorAll('button');
	let view;
	for (const tab of timelineTabs) {
		tab.onclick = () => {
			view = view === tab.dataset.view ? undefined : tab.dataset.view;
			renderTimeline();
			$('events').scrollTop = 0;
		};
	}

	/** Keep the conversation mounted. Selecting an event jumps to its original controls. */
	function renderTimeline() {
		const turns = state.turns || [];
		$('timeline').hidden = !state.trusted || !turns.length;
		const counts = {
			activity: turns.length,
			plans: turns.filter(turn => turn.mode === 'plan').length,
			checks: turns.filter(turn => turn.check).length,
			checkpoints: turns.reduce((sum, turn) => sum + Number(!!turn.checkpoint) + turn.edits.filter(edit => edit.state === 'applied').length, 0),
			changes: turns.reduce((sum, turn) => sum + turn.edits.length, 0)
		};
		if (!counts[view] || $('timeline').hidden) { view = undefined; }
		for (const tab of timelineTabs) {
			const kind = tab.dataset.view;
			tab.hidden = !counts[kind];
			tab.querySelector('span').textContent = String(counts[kind]);
			tab.setAttribute('aria-expanded', String(view === kind));
		}
		const list = $('events');
		const scroll = list.scrollTop;
		const focus = [...list.children].indexOf(document.activeElement);
		list.replaceChildren();
		list.hidden = !view;
		if (!view) { return; }
		const sections = $('conversation').querySelectorAll('.turn');
		function entry(index, target, heading, detail, glyph, status) {
			const item = button(heading + (detail ? ' · ' + detail : ''), 'event', () => {
				if (target.matches('details')) { target.open = true; }
				target.tabIndex = -1;
				target.focus({ preventScroll: true });
				target.scrollIntoView({ block: 'start' });
			}, glyph);
			const description = node('span', 'event-description');
			description.append(node('span', '', heading));
			if (detail) { description.append(node('small', '', detail)); }
			item.append(description, node('small', status, '#' + (index + 1)));
			list.append(item);
		}
		for (let i = turns.length - 1; i >= 0; i--) {
			const turn = turns[i];
			const section = sections[i];
			if (view === 'activity') {
				const live = state.busy && state.running === state.id && i === turns.length - 1;
				const step = turn.steps.at(-1) || turn.answer || '';
				entry(i, section, turn.prompt, (live ? label('working') + ' ' : '') + step.slice(0, 180), live ? 'model' : 'restore', live ? 'busy' : '');
			} else if (view === 'plans' && turn.mode === 'plan') {
				entry(i, section, turn.prompt, turn.answer?.trim().slice(0, 240), 'model');
			} else if (view === 'checks' && turn.check) {
				const passed = turn.check.exitCode === 0;
				entry(i, section.querySelector('.check-output'), turn.check.command, label(passed ? 'passed' : 'failed'), 'terminal', passed ? 'passed' : 'failed');
			} else if (view === 'changes' || view === 'checkpoints') {
				if (view === 'checkpoints' && turn.checkpoint) { entry(i, section.querySelector('.bookmark'), turn.checkpoint, turn.prompt, 'restore'); }
				const rows = section.querySelectorAll('.change');
				turn.edits.forEach((edit, j) => {
					if (view === 'checkpoints' && edit.state !== 'applied') { return; }
					const status = edit.recovery && edit.recovery !== 'ready' ? label(edit.recovery) : edit.state === 'pending' ? label('review') : label(edit.state);
					entry(i, rows[j], edit.path, status + ' · +' + edit.added + ' −' + edit.removed, 'file', edit.state);
				});
			}
		}
		list.children[focus]?.focus({ preventScroll: true });
		list.scrollTop = scroll;
	}

	function renderFollowUps() {
		const panel = $('followUps');
		const items = state.followUps || [];
		panel.replaceChildren();
		panel.hidden = !state.trusted || !items.length;
		if (panel.hidden) { return; }
		const heading = node('div', 'queue-heading');
		heading.append(node('strong', '', label(state.queueToken ? 'queued' : 'paused') + ' · ' + items.length));
		if (!state.busy) {
			const resume = button(label('resume'), 'resume', () => send('resumeQueue', { id: state.id, key: items[0].key }));
			resume.textContent = label('resume');
			resume.disabled = !state.canResume;
			heading.append(resume);
		}
		panel.append(heading);
		if (!state.busy && !state.canResume) { panel.append(node('small', '', label('blocked'))); }
		for (const item of items) {
			const row = node('div', 'follow-up');
			const text = node('span', '', item.prompt);
			text.title = item.prompt;
			row.append(text, button(label('remove') + ' ' + item.prompt, 'remove-queued', () => send('removeQueued', { id: state.id, key: item.key }), 'close'));
			panel.append(row);
		}
	}

	const appearancePanel = $('appearancePanel');
	const accents = [...$('accents').querySelectorAll('input')];
	const palettes = [...$('palettes').querySelectorAll('input')];
	const appearanceDefaults = { theme: 'graphite', size: 14, compact: false, reducedMotion: false };
	let savedLook = appearanceDefaults;
	const hub = $('settingsHub');
	const guide = $('guide');
	const search = $('searchSettings');
	function filterSettings() {
		const words = search.value.toLowerCase().trim().split(/\s+/);
		let count = 0;
		for (const group of hub.querySelectorAll('section')) {
			const heading = group.querySelector('h3').textContent;
			const buttons = group.querySelectorAll('button');
			for (const entry of buttons) {
				const text = (heading + ' ' + entry.textContent).toLowerCase();
				entry.hidden = !words.every(word => text.includes(word));
				if (!entry.hidden) { count++; }
			}
			group.hidden = !group.querySelector('button:not([hidden])');
		}
		$('noSettings').hidden = count > 0;
		hub.querySelector('.sheet-body').scrollTop = 0;
	}
	function openHub() {
		closeMenu();
		guide.close();
		$('settingsError').textContent = search.value = '';
		filterSettings();
		hub.showModal();
		search.focus();
	}
	function openGuide() {
		closeMenu();
		hub.close();
		$('guideExplore').disabled = !state?.root || !state.trusted || !!prompt.value;
		guide.showModal();
	}
	search.oninput = filterSettings;
	search.onkeydown = event => {
		if (event.key === 'ArrowDown' || event.key === 'Enter') {
			event.preventDefault();
			hub.querySelector('section button:not([hidden])')?.focus();
		}
	};
	$('firstSteps').onclick = $('openGuide').onclick = openGuide;
	$('projectPrefs').onclick = $('guideSettings').onclick = $('preferences').onclick = $('quickSettings').onclick = openHub;
	$('guideExplore').onclick = () => {
		if (prompt.value || !state?.trusted || !state.root) { return; }
		guide.close();
		if (narrow()) { document.body.classList.add('collapsed'); }
		document.querySelector('#shortcuts [data-task="Explore project"]').click();
	};
	for (const close of document.querySelectorAll('[data-close]')) {
		close.onclick = () => close.closest('dialog').close();
	}
	for (const entry of document.querySelectorAll('[data-setting]')) {
		entry.onclick = () => {
			entry.closest('dialog').close();
			send('preference', { key: entry.dataset.setting });
		};
	}
	$('importSettings').onclick = () => $('settingsFile').click();
	$('settingsFile').onchange = async event => {
		const file = event.target.files[0];
		event.target.value = '';
		if (!file) { return; }
		if (file.size > 1048576) { $('settingsError').textContent = label('invalidSize'); return; }
		try {
			const content = await file.text();
			if (!hub.open) { return; }
			hub.close();
			send('importSettings', { prompt: content });
		} catch (error) { $('settingsError').textContent = error.message; }
	};
	document.addEventListener('keydown', event => {
		if (event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key !== ',') { return; }
		event.preventDefault();
		if (!document.querySelector('dialog[open]')) { openHub(); }
	});
	const colors = ['background', 'foreground', 'accent'];
	const initialColors = { background: '#141922', foreground: '#f3f6ff', accent: '#ffbf80' };
	function validPalette(palette) {
		if (!colors.every(key => typeof palette?.[key] === 'string' && /^#[0-9a-f]{6}$/i.test(palette[key]))) { return false; }
		function luminance(hex) {
			const [r, g, b] = hex.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255)
				.map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
			return .2126 * r + .7152 * g + .0722 * b + .05;
		}
		const bg = luminance(palette.background);
		return [palette.foreground, palette.accent].every(color => {
			const ratio = luminance(color) / bg;
			return Math.max(ratio, 1 / ratio) >= 4.5;
		});
	}
	function applyLook(look) {
		const body = document.body;
		const custom = look.theme === 'custom' && validPalette(look.colors);
		body.dataset.theme = look.theme === 'custom' && !custom ? 'graphite' : look.theme;
		body.dataset.accent = look.accent || 'white';
		body.dataset.font = look.font || 'system';
		body.classList.toggle('match-editor', !look.separateEditor && !appearancePanel.open);
		for (const key of colors) { body.style.setProperty('--custom-' + key, custom ? look.colors[key] : ''); }
		body.classList.toggle('wide-look', !!look.wide);
		body.classList.toggle('compact-look', look.compact);
		body.classList.toggle('quiet-look', look.reducedMotion);
		document.documentElement.style.fontSize = look.size + 'px';
		resize();
	}
	function setLook(look) {
		for (const radio of accents) { radio.checked = radio.value === (look.accent || 'white'); }
		$('matchEditor').checked = !look.separateEditor;
		for (const radio of palettes) { radio.checked = radio.value === look.theme; }
		$('lookSize').value = String(look.size);
		$('lookCompact').checked = look.compact;
		$('lookMotion').checked = look.reducedMotion;
		$('lookWide').checked = !!look.wide;
		$('lookChord').checked = !!look.chord;
		$('lookFont').value = look.font || 'system';
		for (const key of colors) { $(key).value = look.colors?.[key] || initialColors[key]; }
		previewLook();
	}
	function readLook() {
		const look = { theme: palettes.find(radio => radio.checked)?.value || 'graphite', size: Number($('lookSize').value),
			compact: $('lookCompact').checked, reducedMotion: $('lookMotion').checked };
		const accent = accents.find(radio => radio.checked)?.value;
		if (accent && accent !== 'white') { look.accent = accent; }
		if (!$('matchEditor').checked) { look.separateEditor = true; }
		if ($('lookWide').checked) { look.wide = true; }
		if ($('lookChord').checked) { look.chord = true; }
		if ($('lookFont').value !== 'system') { look.font = $('lookFont').value; }
		const palette = Object.fromEntries(colors.map(key => [key, $(key).value.trim()]));
		if (look.theme === 'custom' || (validPalette(palette) && colors.some(key => palette[key] !== initialColors[key]))) { look.colors = palette; }
		return look;
	}
	function previewLook() {
		const look = readLook();
		$('customColors').hidden = look.theme !== 'custom';
		$('accents').hidden = ['custom','contrast'].includes(look.theme);
		$('accentHint').hidden = !$('accents').hidden;
		const invalid = look.theme === 'custom' && !validPalette(look.colors);
		$('paletteWarning').textContent = invalid ? label('invalidPalette') : '';
		$('saveLook').disabled = invalid;
		if (!invalid) { applyLook(look); }
	}
	$('importTheme').onclick = () => $('themeFile').click();
	$('themeFile').onchange = async event => {
		const file = event.target.files[0];
		event.target.value = '';
		if (!file) { return; }
		try {
			if (file.size > 1048576) { throw Error(); }
			const theme = JSON.parse(await file.text());
			const palette = theme.colors ? { background: theme.colors['editor.background'], foreground: theme.colors['editor.foreground'],
				accent: theme.colors['textLink.foreground'] || theme.colors.focusBorder } : theme;
			if (!appearancePanel.open || !validPalette(palette)) { throw Error(); }
			setLook({ ...readLook(), theme: 'custom', colors: palette });
		} catch {
			$('paletteWarning').textContent = label('invalidImport') + ' ' + label('invalidPalette');
		}
	};
	$('appearance').onclick = $('openLook').onclick = () => {
		closeMenu();
		hub.close();
		setLook(savedLook);
		appearancePanel.showModal();
		document.body.classList.remove('match-editor');
		appearancePanel.scrollTop = 0;
	};
	appearancePanel.oninput = event => { if (event.target.type !== 'file') { previewLook(); } };
	$('resetLook').onclick = () => setLook(appearanceDefaults);
	$('cancelLook').onclick = () => appearancePanel.close();
	appearancePanel.onclose = () => applyLook(savedLook);
	$('saveLook').onclick = () => {
		savedLook = readLook();
		send('appearance', { appearance: savedLook });
		appearancePanel.close();
	};

	function render(next) {
		const changed = next.id !== state?.id || next.root !== state?.root;
		if (changed && state && !submitting && next.trusted) {
			drafts.set(state.id || state.root, prompt.value);
			prompt.value = drafts.get(next.id || next.root) || '';
		}
		if (changed || !next.trusted || next.mode !== state?.mode) { paths = undefined; closeMenu(); }
		if (!next.trusted || (state && (next.root !== state.root || (state.id && next.id !== state.id)))) {
			clearVisuals();
			stopInspecting();
			iframe.removeAttribute('src');
			iframe.hidden = true;
			$('blank').hidden = false;
			history.length = 0;
			pointer = -1;
			address.value = '';
			updateNav();
		}
		if (!next.trusted && state?.trusted) { prompt.value = ''; drafts.clear(); revisions.clear(); }
		if (changed || !next.trusted) {
			hideAssignments(true);
			resetVoice();
			dismissImport();
			view = undefined;
			$('workers').hidden = false;
			$('monitorToggle').setAttribute('aria-expanded', 'true');
		}
		if (diff) {
			const edit = next.turns?.[diff.index]?.edits.find(item => item.path === diff.path);
			if (changed || !next.trusted || !edit || edit.state !== diff.state || edit.version !== diff.version ||
				(edit.recovery && !['ready', 'changed'].includes(edit.recovery))) { switchPreview(false); }
		}
		if (!next.trusted && split) { switchPreview(false); }
		state = next;
		const look = next.appearance || appearanceDefaults;
		$('currentModel').textContent = next.model;
		$('modelSummary').textContent = next.modelSummary || next.model;
		$('guideFolder').textContent = next.root || label('open');
		$('guideModel').textContent = next.model;
		$('guideTrust').hidden = !!next.trusted;
		$('guideExplore').disabled = !next.root || !next.trusted || !!prompt.value;
		if (document.body.dataset.theme === undefined || JSON.stringify(savedLook) !== JSON.stringify(look)) {
			savedLook = look;
			if (!appearancePanel.open) { applyLook(savedLook); }
		}
		if (changed && typeof state.cloudDraft === 'string') { prompt.value = state.cloudDraft; }
		$('threadSync').classList.toggle('enabled', state.cloudRev !== undefined);
		$('threadSync').title = state.cloudRev !== undefined ? 'Sync active · r' + state.cloudRev : 'Pair or resume a cloud thread';
		$('ssh').classList.toggle('enabled', !!state.sshStatus);
		$('ssh').title = state.sshStatus || $('ssh').textContent;
		$('plugins').disabled = $('skills').disabled = !state.trusted || !state.root || state.busy;
		$('mcp').classList.toggle('enabled', !!state.automaticTools);
		$('mcp').hidden = state.mode !== 'agent';
		$('mcp').disabled = !state.toolRunning && (!state.trusted || !state.root || state.busy);
		$('mcp').textContent = state.toolRunning ? label('stop') : 'MCP';
		$('mcp').title = state.toolRunning ? label('stop') : toolLabel;
		$('mcp').setAttribute('aria-label', $('mcp').title);
		renderPanels();
		renderWorkers();
		$('mode').disabled = state.busy;
		$('mode').dataset.mode = state.mode;
		$('mode').querySelector('span').textContent = label(modes[state.mode]);
		$('checks').disabled = !state.trusted || !state.root || state.busy;
		$('checks').hidden = !['agent', 'debug'].includes(state.mode);
		currentFile(state.activeFile);
		if ((changed || !state.trusted) && searchChats.open) { searchChats.close(); }
		if ((changed || !state.trusted) && actions.matches(':popover-open')) { actions.hidePopover(); }
		$('moreChat').disabled = !state.trusted || !state.root;
		for (const item of actions.querySelectorAll('[data-chat]')) {
			item.disabled = !state.trusted || (!['history','projectPrompts'].includes(item.dataset.chat) && (!state.id || state.busy));
		}
		for (const item of actions.querySelectorAll('[data-tool]')) { item.disabled = $(item.dataset.tool).disabled; }
		const active = Boolean(state.id);
		const project = state.root || label('open');
		$('title').textContent = state.title || label('new');
		$('title').title = $('title').textContent;
		$('empty').hidden = active;
		$('messages').hidden = !active;
		for (const id of ['workspacePicker', 'projectSwitch']) {
			$(id).querySelector('strong').textContent = project;
			$(id).title = project;
		}
		$('projectSwitch').querySelector('.avatar').textContent = state.root ? Array.from(state.root)[0]?.toUpperCase() : '+';
		$('projectBranch').hidden = !state.trusted || !state.branch;
		$('projectBranch').querySelector('span').textContent = state.trusted ? state.branch || '' : '';
		$('workLocation').disabled = $('parallel').disabled || $('parallel').hidden;
		if (changed || active || next.coding || $('workLocation').disabled) { $('workLocations').hidePopover(); }
		$('switchViews').hidden = !!next.nativeModes && !dock;
		const coding = !dock && !!next.coding;
		if (coding !== document.body.classList.contains('coding')) {
			document.body.classList.toggle('coding', coding);
			document.body.classList.toggle('collapsed', coding || narrow());
		}
		document.body.classList.toggle('home', !active && !coding && !dock);
		$('projectPanel').hidden = !coding;
		$('projectStatus').hidden = !state.root || !state.trusted;
		$('agentTab').setAttribute('aria-pressed', String(!coding));
		$('splitTab').setAttribute('aria-pressed', String(coding));
		if (coding) { renderTaskGroups(); }
		if (dock) { renderChatTabs(); $('dockBrowser').disabled = !state.trusted; }
		$('folderName').textContent = project;
		$('trust').hidden = state.trusted;
		$('automatic').setAttribute('aria-pressed', String(state.automatic));
		$('provider').firstElementChild.textContent = state.model;
		$('provider').title = state.model;
		$('voiceToggle').disabled = $('importPrompt').disabled = $('previewToggle').disabled = !state.trusted;
		$('contextBudget').hidden = !state.files.length && !state.extra?.length;
		$('files').replaceChildren();
		if (state.skill) {
			const chip = button(label('remove') + ' ' + state.skill, 'skill-chip', () => send('clearSkill'));
			chip.append(icon('model'), node('span', '', state.skill), icon('close', 'tiny'));
			$('files').append(chip);
		}
		for (const path of state.extra || []) {
			const item = button(label('remove') + ' ' + path, '', () => send('removeExtra', { path }));
			item.append(icon('file'), node('span', '', path), icon('close', 'tiny'));
			$('files').append(item);
		}
		for (const path of state.files) {
			const item = button(label('remove') + ' ' + path, '', () => send('remove', { path }));
			item.append(icon('file'), node('span', '', path + (state.selection === path ? ' · ' + label('selection') : '')), icon('close', 'tiny'));
			$('files').append(item);
		}
		renderThreads();
		const messages = $('messages');
		const atEnd = changed || messages.scrollTop + messages.clientHeight > messages.scrollHeight - 50;
		$('nextEdit').hidden = (state.turns || []).flatMap(turn => turn.edits).filter(edit => edit.state === 'pending').length < 2;
		$('previousEdit').hidden = $('nextEdit').hidden;
		$('conversation').replaceChildren();
		if (state.cloudPlan) { $('conversation').append(node('div', 'question', 'Shared plan\n' + state.cloudPlan)); }
		for (const [index, turn] of (state.turns || []).entries()) {
			const section = node('div', 'turn');
			const checkpoint = node('div', 'bookmark');
			if (turn.checkpoint) { checkpoint.append(icon('restore'), node('strong', '', turn.checkpoint)); }
			if (!state.busy) {
				checkpoint.append(button(label('checkpoint'), 'save-point', () => send('checkpoint', { id: state.id, index }), 'restore'));
				const fork = button(label('fork'), 'fork-chat', () => send('forkChat', { id:state.id, index }), 'parallelIcon');
				checkpoint.append(fork);
				if (turn.checkpoint) {
					const branch = button(label('branch'), 'branch', () => send('branch', { id: state.id, index }));
					branch.textContent = label('branch');
					checkpoint.append(branch);
				}
			}
			section.append(node('div', 'question', turn.prompt), checkpoint);
			if (turn.mode && turn.mode !== 'agent') { section.append(node('div', 'mode-caption', label(modes[turn.mode]))); }
			for (const step of turn.steps) { section.append(node('div', 'step', step)); }
			if (turn.draft) { section.append(node('pre', 'draft', turn.draft)); }
			if (turn.usage) { section.append(node('div', 'index-health usage', turn.usage)); }
			if (turn.index) {
				const i = turn.index;
				const stats = [label('health') + ' · ' + label(i.dense ? 'dense' : 'offline'), i.files + ' ' + label('fileCount'), i.symbols + ' ' + label('symbols'), i.refreshed + ' ' + label('updated'), i.skipped + ' ' + label('skipped')];
				if (i.limited) { stats.push(label('limited')); }
				section.append(node('div', 'index-health', stats.join(' · ')));
			}
			if (turn.context?.length) {
				section.append(node('div', 'index-health', label('budget') + ' · ' + turn.contextSize + '/16000 · ' + turn.context.join(', ')));
			}
			if (turn.sources?.length) {
				const refs = node('details', 'sources');
				refs.open = /^\s*\/(symbol|docs)\s/i.test(turn.prompt);
				refs.append(node('summary', '', label('sources') + ' · ' + turn.sources.length));
				for (const [hunk, ref] of turn.sources.entries()) {
					const link = button(ref.path, 'source', () => send('source', { index, hunk, id: state.id }), 'file');
					link.append(node('span', '', ref.image ? label('image') + ' · ' + ref.path : ref.path + ':' + ref.line));
					refs.append(link);
				}
				section.append(refs);
			}
			if (turn.comparison?.length) {
				const grid = node('div', 'comparison');
				for (const response of turn.comparison) {
					const card = node('article', 'model-result');
					const link = button(response.title, 'model-open', () => send('thread', { id: response.id }));
					link.textContent = response.title;
					card.append(link, node('div', 'answer', response.text || label('working')));
					if (response.usage) { card.append(node('div', 'step', response.usage)); }
					grid.append(card);
				}
				section.append(grid);
			}
			if (turn.answer && (state.busy || !revisions.has(state.id + '/' + index))) { section.append(node('div', 'answer', turn.answer)); }
			if (turn.mode === 'plan' && turn.answer && !state.busy) { renderPlan(turn, index, section); }
			if (turn.expired) { section.append(node('div', 'recovery-note', label('expired'))); }
			if (turn.edits.some(edit => edit.recovery)) { section.append(node('div', 'index-health', label('recovered'))); }
			if (turn.edits.length) { section.append(...turn.edits.map(edit => renderChange(edit, index))); }
			renderCheck(turn, index, section);
			$('conversation').append(section);
		}
		if (state.busy && state.running === state.id) { $('conversation').append(node('p', 'step busy', label('working'))); }
		renderTimeline();
		renderFollowUps();
		if (atEnd) { messages.scrollTop = messages.scrollHeight; }
		prompt.placeholder = dock && !active ? label('chatPrompt') : state.mode === 'agent' ? (active ? label('prompt') : label('ask')) : label(modes[state.mode] + 'Hint');
		const elsewhere = state.busy && state.running !== state.id;
		$('submit').firstElementChild.firstElementChild.setAttribute('href', elsewhere ? '#restore' : state.busy ? '#stop' : '#send');
		$('submit').title = label(elsewhere ? 'runningThread' : state.busy ? 'stop' : 'send');
		$('submit').setAttribute('aria-label', $('submit').title);
		if (submitting && (state.busy || next.turns?.at(-1)?.prompt === prompt.value.trim())) {
			prompt.value = '';
			submitting = false;
		}
		resize();
	}

	function resize() {
		prompt.style.height = 'auto';
		prompt.style.height = prompt.scrollHeight + 'px';
		$('steer').hidden = !state?.steerable || !prompt.value.trim();
		$('enqueue').hidden = !state?.queueToken || !prompt.value.trim();
		$('enqueue').disabled = state?.followUps?.length >= 5 || prompt.value.trim().length > 16000 || /^\/(test|isolate)(?:\s|$)/i.test(prompt.value.trim());
		document.body.classList.toggle('drafting', Boolean(prompt.value.trim()) || !!state?.busy);
		$('submit').disabled = !state || (!state.busy && !prompt.value.trim());
	}

	function submit() {
		if (!state) { return; }
		if (state.busy) {
			send(state.id === state.running ? 'cancel' : 'thread', { id: state.running });
			return;
		}
		if (!state.root) { send('openFolder'); return; }
		if (!state.trusted) { send('trust'); return; }
		if (!prompt.value.trim() || submitting) { return; }
		closeMenu();
		const nested = /^\/[\w-]+(?:\/[\w-]+)+(?=\s|$)/.exec(prompt.value);
		if (nested) {
			send('projectPrompts', {id:state.id, prompt:nested[0]});
			return;
		}
		const action = new Map([['/commands','projectPrompts'],['/history','history'],['/fork','forkChat'],['/rename','renameChat'],['/export','exportChat'],['/new','new']]).get(prompt.value.trim());
		if (action) {
			if (!state.id && !['history','new','projectPrompts'].includes(action)) { toast(label('noMatches')); return; }
			prompt.value = '';
			send('cloudDraft', { id:state.id, prompt:'' });
			resize();
			if (action === 'history') { openHistory(); }
			else { send(action, {id:state.id}); }
			return;
		}
		const test = prompt.value.trim().match(/^\/(test|isolate)(?:\s+(.+))?$/);
		if (test) {
			if (!['agent', 'debug'].includes(state.mode)) { toast(label('checkHint')); return; }
			if (test[2] && !state.checks.includes(test[2])) { $('checks').click(); return; }
			send('cloudDraft', { id: state.id, prompt: '' });
			send(test[1] === 'isolate' ? 'isolate' : 'verify', { command: test[2] });
			prompt.value = '';
			resize();
			return;
		}
		submitting = true;
		send('cloudDraft', { id: state.id, prompt: '' });
		send('send', { id: state.id, prompt: prompt.value });
	}

	let diff;
	let rangeIndex = 0;
	function selectRange(direction) {
		const blocks = $('ranges').children;
		rangeIndex = (rangeIndex + direction + blocks.length) % blocks.length;
		$('position').textContent = (rangeIndex + 1) + '/' + blocks.length;
		blocks[rangeIndex].scrollIntoView({ block: 'start' });
	}

	function inspectChanges(data) {
		const edit = state?.turns?.[data.index]?.edits.find(edit => edit.path === data.path);
		if (dock || !state?.trusted || data.id !== state.id || !edit || edit.state !== data.state || edit.version !== data.version) { return; }
		if (split && !diff) { switchPreview(false); }
		diff = data;
		split = true;
		document.body.classList.add('split');
		document.body.classList.toggle('collapsed', narrow());
		$('diffPanel').hidden = false;
		$('diffPath').textContent = $('diffPath').title = data.path;
		const root = $('ranges');
		root.replaceChildren();
		for (const range of data.ranges) {
			const block = node('div', 'range');
			for (const side of ['removed', 'added']) {
				const code = node('pre', side);
				const line = side === 'removed' ? range.line : range.modified;
				code.append(node('small', '', label('line') + ' ' + line), node('code', '', range[side]));
				block.append(code);
			}
			root.append(block);
		}
		$('prevRange').disabled = $('nextRange').disabled = data.ranges.length < 2;
		$('position').textContent = '';
		rangeIndex = 0;
		if (data.ranges.length) { selectRange(0); }
		else { root.append(node('p', 'quiet', label('noDiff'))); }
		renderThreads();
	}
	$('nextRange').onclick = () => selectRange(1);
	$('prevRange').onclick = () => selectRange(-1);
	$('closeDiff').onclick = () => switchPreview(false);
	$('diffEditor').onclick = () => {
		const { id, path, index } = diff;
		switchPreview(false);
		send('review', { id, path, index });
	};
	$('expandPreview').onclick = () => {
		const wide = document.body.classList.toggle('wide-browser');
		$('expandPreview').setAttribute('aria-pressed', String(wide));
	};

	function narrow() { return dock || window.innerWidth <= (split ? 905 : state?.panels?.length ? 960 : 680); }
	function switchPreview(show) {
		if (show && !state?.trusted) { return; }
		diff = undefined;
		$('diffPanel').hidden = true;
		$('ranges').replaceChildren();
		document.body.classList.remove('wide-browser');
		$('expandPreview').setAttribute('aria-pressed', 'false');
		split = show;
		$('preview').hidden = !show;
		document.body.classList.toggle('split', show);
		document.body.classList.toggle('collapsed', narrow());
		renderThreads();
		if (show) { fitPreview(); address.focus(); address.select(); }
		else { stopInspecting(); prompt.focus(); }
	}

	function navigate(value, remember) {
		try {
			if (!state?.trusted) { throw Error(); }
			const url = new URL(value.includes('://') ? value : 'http://' + value);
			if (!['localhost', '127.0.0.1'].includes(url.hostname) || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
				throw Error();
			}
			if (remember && history[pointer] !== url.href) {
				history.splice(++pointer);
				history.push(url.href);
			}
			if (url.href !== iframe.getAttribute('src')) { clearTests(); }
			address.value = url.href;
			stopInspecting();
			iframe.src = url.href;
			iframe.hidden = false;
			$('blank').hidden = true;
			updateNav();
		} catch {
			address.value = history[pointer] || '';
			toast(label('localOnly'));
		}
	}

	function updateNav() {
		$('back').disabled = pointer < 1;
		$('forward').disabled = pointer >= history.length - 1;
		$('refresh').disabled = pointer < 0;
		$('inspect').disabled = pointer < 0;
	}
	let size = 'fit';
	let rotated = false;
	const stage = $('stage');
	const sizes = $('sizes').querySelectorAll('button');
	function fitPreview() {
		const preset = state?.previewSizes?.[size === 'fit' && inspecting ? 'desktop' : size];
		const width = preset ? (rotated ? preset.height : preset.width) : stage.clientWidth;
		const height = preset ? (rotated ? preset.width : preset.height) : stage.clientHeight;
		const scale = preset && !inspecting ? Math.min(1, stage.clientWidth / width, stage.clientHeight / height) : 1;
		iframe.style.width = preset ? width + 'px' : '100%';
		iframe.style.height = preset ? height + 'px' : '100%';
		iframe.style.transform = 'translate(-50%, -50%) scale(' + scale + ')';
		$('dimensions').textContent = width && height ? width + ' × ' + height + (scale < 1 ? ' · ' + Math.round(scale * 100) + '%' : '') : '';
		for (const control of sizes) { control.setAttribute('aria-pressed', String(control.dataset.size === size)); }
		$('rotate').disabled = size === 'fit';
		$('rotate').setAttribute('aria-pressed', String(rotated));
	}
	function changeSize(next, orientation) {
		if (size === next && rotated === orientation) { return; }
		clearTests();
		const restart = inspecting;
		stopInspecting();
		size = next;
		rotated = orientation;
		fitPreview();
		if (restart) { $('inspect').click(); }
	}
	for (const control of sizes) { control.onclick = () => changeSize(control.dataset.size, false); }
	$('rotate').onclick = () => changeSize(size, !rotated);
	new ResizeObserver(fitPreview).observe(stage);
	let inspecting = false;
	let capturing = false;
	let lastAction;
	// Keep the standalone Web and desktop formatters in sync. Speech can prepare text only.
	function spokenDraft(raw, mode) {
		const text = raw.trim();
		if (!text || mode === 'dictate') { return text; }
		if (mode === 'command') {
			const command = text.replace(/[.!?]+$/, '');
			if (/^explore project$/i.test(command)) { return 'Explore project'; }
			if (/^find (todos|to dos|to-dos)$/i.test(command)) { return 'Find TODOs'; }
			const match = /^(search for|find symbol|look up docs for|write code for|add tests for|explain|fix) (.+)$/i.exec(command);
			if (!match) { return ''; }
			const prefix = { 'search for': '/search ', 'find symbol': '/symbol ', 'look up docs for': '/docs ',
				'write code for': 'Implement ', 'add tests for': 'Add tests for ', explain: 'Explain ', fix: 'Fix ' };
			return prefix[match[1].toLowerCase()] + match[2];
		}
		const words = {
			'new line': '\n', 'open paren': '(', 'close paren': ')', 'open brace': '{', 'close brace': '}',
			'open bracket': '[', 'close bracket': ']', 'strict equals': '===', 'double equals': '==',
			'fat arrow': '=>', 'double quote': '"', 'single quote': "'", 'plus plus': '++', 'equals': '=',
			'semicolon': ';', 'colon': ':', 'comma': ',', 'dot': '.', 'plus': '+', 'minus': '-', 'underscore': '_',
			'zero':'0', 'one':'1', 'two':'2', 'three':'3', 'four':'4', 'five':'5', 'six':'6', 'seven':'7', 'eight':'8', 'nine':'9'
		};
		const tokens = new RegExp('\\b(' + Object.keys(words).join('|') + ')\\b', 'gi');
		let depth = 0;
		return text.replace(/\.$/, '').replace(tokens, token => words[token.toLowerCase()])
			.replace(/[ \t]+([),;:\]}])/g, '$1').replace(/([(\[])[ \t]+/g, '$1')
			.replace(/[ \t]*([._])[ \t]*/g, '$1').replace(/([\w$]) +\(/g, '$1(')
			.replace(/(["']) ([^"'\n]+?) \1/g, '$1$2$1')
			.split('\n').map(line => {
				line = line.trim();
				if (line.startsWith('}')) { depth = Math.max(0, depth - 1); }
				const indent = '  '.repeat(depth);
				if (line.endsWith('{')) { depth = Math.min(20, depth + 1); }
				return indent + line;
			}).join('\n');
	}
	let speechKey;
	function endSpeech() {
		if (speechKey) { send('stopSpeech', { key: speechKey }); }
		speechKey = undefined;
		$('listen').textContent = label('listen');
		$('voiceState').textContent = '';
	}
	function resetVoice() {
		endSpeech();
		$('voiceBox').hidden = true;
		$('voiceRaw').value = $('spokenPreview').value = '';
		$('voiceToggle').setAttribute('aria-expanded', 'false');
	}
	function formatVoice() {
		$('spokenPreview').value = spokenDraft($('voiceRaw').value, $('voiceMode').value);
		$('useVoice').disabled = !$('spokenPreview').value.trim() || !!speechKey;
	}
	$('voiceToggle').onclick = () => {
		if (!$('voiceBox').hidden) { resetVoice(); return; }
		if (!state?.trusted) { return; }
		$('voiceBox').hidden = false;
		$('voiceToggle').setAttribute('aria-expanded', 'true');
		formatVoice();
		$('voiceRaw').focus();
	};
	$('listen').onclick = () => {
		if (speechKey) { endSpeech(); formatVoice(); return; }
		speechKey = String(Date.now());
		$('listen').textContent = label('cancelSpeech');
		$('useVoice').disabled = true;
		send('dictate', { id: state.id, key: speechKey });
	};
	$('voiceRaw').oninput = $('voiceMode').onchange = formatVoice;
	$('spokenPreview').oninput = () => { $('useVoice').disabled = !!speechKey || !$('spokenPreview').value.trim(); };
	$('useVoice').onclick = () => {
		const value = $('spokenPreview').value.trim();
		if (!state?.trusted || !value || speechKey || $('voiceBox').hidden) { return; }
		if ((prompt.value.trim() + '\n\n' + value).trim().length > 16000) { toast(label('fullHandoff')); return; }
		resetVoice();
		writeDraft(value);
	};
	$('voiceDismiss').onclick = resetVoice;
	document.addEventListener('visibilitychange', () => { if (document.hidden) { endSpeech(); formatVoice(); } });

	let importSequence = 0;
	function dismissImport() {
		importSequence++;
		$('webReturn').hidden = true;
		$('incoming').value = '';
		$('returnFile').value = '';
	}
	$('dismissReturn').onclick = dismissImport;
	$('importPrompt').onclick = () => {
		if (!state?.trusted) { return; }
		dismissImport();
		$('returnFile').click();
	};
	$('returnFile').onchange = async event => {
		const file = event.target.files[0];
		if (!file || !state?.trusted) { return; }
		dismissImport();
		const sequence = importSequence;
		try {
			if (file.size > 100000) { throw Error(); }
			const data = JSON.parse(await file.text());
			if (sequence !== importSequence || !state?.trusted) { return; }
			if (data?.format !== 'codenith.draft.v1' || typeof data.draft !== 'string' || !data.draft.trim() || data.draft.length > 16000) { throw Error(); }
			if (split) { switchPreview(false); }
			if (narrow()) { document.body.classList.add('collapsed'); }
			$('connections').open = false;
			$('incoming').value = data.draft;
			$('webReturn').hidden = false;
			$('incoming').focus();
		} catch {
			if (sequence === importSequence) { toast(label('badHandoff')); }
		}
	};
	$('appendReturn').onclick = () => {
		const text = $('incoming').value.trim();
		if (!state?.trusted || $('webReturn').hidden || !text) { return; }
		if (prompt.value.trim().length + (prompt.value.trim() ? 2 : 0) + text.length > 16000) { toast(label('fullHandoff')); return; }
		dismissImport();
		writeDraft(text);
	};

	let target;
	let point;
	let paint;
	let interaction = false;
	let baseline;
	let generation;
	let attachment;
	let checks = [];
	let marks = [];
	function clearVisuals() {
		generation = attachment = undefined;
		$('art').removeAttribute('src');
		$('art').hidden = $('saveArt').disabled = true;
		$('generateArt').disabled = false;
		$('artPrompt').value = '';
		clearTests();
		clearMarks();
	}
	function clearMarks() {
		marks = [];
		$('pins').replaceChildren();
		$('notes').replaceChildren();
		$('clearMarks').hidden = true;
	}
	function clearTests() {
		baseline = undefined;
		checks = [];
		$('runTests').disabled = $('compareShot').disabled = true;
		$('uiResults').replaceChildren();
		$('pixelResult').textContent = '';
		$('pixelDiff').hidden = true;
		$('pixelDiff').width = 0;
	}
	function writeDraft(message) {
		prompt.value = [prompt.value.trim(), message].filter(Boolean).join('\n\n');
		send('cloudDraft', { id: state.id, prompt: prompt.value });
		if (window.innerWidth <= 680 || document.body.classList.contains('wide-browser')) { switchPreview(false); }
		resize();
		prompt.focus();
	}
	function canvas(width, height) {
		const el = document.createElement('canvas');
		el.width = width;
		el.height = height;
		return el;
	}
	function raster(annotated) {
		const shot = $('shot');
		if (!inspecting || capturing || !shot.complete || !shot.naturalWidth) { return; }
		const result = canvas(shot.naturalWidth, shot.naturalHeight);
		const ctx = result.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(shot, 0, 0);
		if (annotated) {
			ctx.font = 'bold 15px sans-serif';
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			marks.forEach(({ x, y }, i) => {
				const cx = Math.max(15, Math.min(result.width - 15, result.width * x));
				const cy = Math.max(15, Math.min(result.height - 15, result.height * y));
				ctx.beginPath();
				ctx.arc(cx, cy, 13, 0, Math.PI * 2);
				ctx.fillStyle = '#1654b9';
				ctx.fill();
				ctx.strokeStyle = '#fff';
				ctx.lineWidth = 2;
				ctx.stroke();
				ctx.fillStyle = '#fff';
				ctx.fillText(String(i + 1), cx, cy);
			});
			if (marks.length) {
				const lines = marks.flatMap((m, i) => ((i + 1) + '. ' + m.note).match(new RegExp('.{1,' + Math.max(8, Math.floor((result.width - 32) / 11)) + '}', 'gu')) || []);
				const annotatedImage = canvas(result.width, result.height + 24 + lines.length * 20);
				const block = annotatedImage.getContext('2d');
				block.fillStyle = '#14223a';
				block.fillRect(0, 0, annotatedImage.width, annotatedImage.height);
				block.drawImage(result, 0, 0);
				block.fillStyle = '#fff';
				block.font = '14px sans-serif';
				lines.forEach((line, i) => block.fillText(line, 16, result.height + 24 + i * 20, result.width - 32));
				return annotatedImage;
			}
		}
		return result;
	}
	$('markShot').onclick = () => {
		const note = $('note').value.trim();
		if (!target || !point || !note || capturing || marks.length >= 10) { toast(label('pinHelp')); return; }
		const marker = node('span', 'marker', String(marks.length + 1));
		marker.style.left = (point.x * 100) + '%';
		marker.style.top = (point.y * 100) + '%';
		$('pins').append(marker);
		marks.push({ ...point, note });
		$('notes').append(node('li', '', note));
		$('clearMarks').hidden = false;
		$('note').value = '';
	};
	$('clearMarks').onclick = clearMarks;
	function savePng(png) {
		if (png && state?.trusted) { send('savePng', { id: state.id, png }); }
	}
	$('saveShot').onclick = () => savePng(raster(true)?.toDataURL());
	$('toCode').onclick = () => {
		const png = raster(true)?.toDataURL();
		if (!png) { return; }
		attachment = String(Date.now());
		send('attachPng', { id: state.id, png, key: attachment });
	};
	$('baseline').onclick = () => {
		const image = raster(false);
		if (!image) { return; }
		baseline = image;
		$('compareShot').disabled = false;
		$('pixelDiff').hidden = true;
		$('pixelResult').textContent = label('savedBaseline') + ' · ' + image.width + ' × ' + image.height;
	};
	$('compareShot').onclick = () => {
		const image = raster(false);
		if (!baseline || !image || image.width !== baseline.width || image.height !== baseline.height) { return; }
		const { width, height } = image;
		const prior = baseline.getContext('2d').getImageData(0, 0, width, height).data;
		const current = image.getContext('2d').getImageData(0, 0, width, height);
		const pixels = current.data;
		let count = 0;
		for (let i = 0; i < pixels.length; i += 4) {
			const changed = Math.max(Math.abs(prior[i] - pixels[i]), Math.abs(prior[i+1] - pixels[i+1]), Math.abs(prior[i+2] - pixels[i+2]), Math.abs(prior[i+3] - pixels[i+3])) > 8;
			if (changed) {
				count++;
				pixels[i] = 255; pixels[i+1] = 45; pixels[i+2] = 110; pixels[i+3] = 255;
			} else { pixels[i+3] = 95; }
		}
		const diff = $('pixelDiff');
		diff.width = width;
		diff.height = height;
		diff.getContext('2d').putImageData(current, 0, 0);
		diff.hidden = false;
		$('pixelResult').textContent = count + ' ' + label('pixelsChanged') + ' · ' + (count * 100 / (width * height)).toFixed(2) + '%';
	};
	$('clearTests').onclick = clearTests;
	function showTests(results) {
		$('uiResults').replaceChildren(...checks.map((item, i) => {
			const status = !results ? '○' : results[i] ? '✓' : '✗';
			return node('li', '', status + ' ' + item.selector + ' · ' + JSON.stringify(item.text));
		}));
	}
	$('addTest').onclick = () => {
		if (capturing || !target?.path || target.path.length > 64 || checks.length >= 16) { return; }
		checks.push({ path: target.path, selector: target.selector, text: target.text });
		$('runTests').disabled = false;
		$('addTest').disabled = checks.length >= 16;
		showTests();
	};
	$('runTests').onclick = () => capture('verify', { checks });
	$('scrollUp').onclick = () => capture('scroll', { index: -1 });
	$('scrollDown').onclick = () => capture('scroll', { index: 1 });
	$('upNode').onclick = () => capture('parent');
	$('applyCss').onclick = () => capture('style', { property: $('cssName').value, value: $('cssValue').value });
	$('resetCss').onclick = () => { paint = undefined; capture('reset'); };
	$('fillColor').onchange = () => capture('style', { property: 'background-color', value: $('fillColor').value });
	function displayArt(png) {
		$('art').src = png;
		$('art').hidden = $('saveArt').disabled = false;
	}
	$('pattern').onclick = () => {
		const banner = canvas(1200, 480);
		const ctx = banner.getContext('2d');
		const gradient = ctx.createLinearGradient(0, 0, 1100, 400);
		gradient.addColorStop(0, $('artFrom').value);
		gradient.addColorStop(1, $('artTo').value);
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, 1200, 480);
		ctx.strokeStyle = '#ffffff55';
		for (let i = 0; i < 48; i++) {
			ctx.beginPath();
			ctx.moveTo(0, 215 + i * 7);
			ctx.bezierCurveTo(320, -245 + i * 12, 760, 760 - i * 13, 1200, 64 + i * 8);
			ctx.stroke();
		}
		displayArt(banner.toDataURL());
	};
	$('generateArt').onclick = () => {
		const text = $('artPrompt').value.trim();
		if (!text || !state?.trusted || generation) { $('artPrompt').focus(); return; }
		generation = String(Date.now());
		$('generateArt').disabled = true;
		send('generateAsset', { id: state.id, key: generation, prompt: text });
	};
	$('saveArt').onclick = () => savePng($('art').getAttribute('src'));

	function stopInspecting() {
		if (!inspecting) { return; }
		inspecting = false;
		target = point = paint = undefined;
		clearMarks();
		$('computed').textContent = $('ancestors').textContent = $('selector').textContent = $('description').textContent = '';
		$('children').replaceChildren();
		$('network').hidden = true;
		$('network').querySelector('pre').textContent = '';
		$('console').textContent = '';
		$('inspector').setAttribute('aria-busy', 'false');
		capturing = false;
		$('inspect').setAttribute('aria-pressed', 'false');
		$('inspector').hidden = true;
		$('annotation').hidden = $('outline').hidden = $('console').hidden = true;
		$('shot').removeAttribute('src');
		$('note').value = '';
		iframe.hidden = pointer < 0;
		fitPreview();
		if (state?.trusted) { send('preview', { preview: { action: 'close' } }); }
	}
	function capture(action, details = {}) {
		if (!inspecting || capturing || !state?.trusted || !history[pointer]) { return; }
		capturing = true;
		lastAction = action;
		$('inspector').setAttribute('aria-busy', 'true');
		send('preview', { preview: { action, url: history[pointer], size: size === 'fit' ? 'desktop' : size, rotated, ...details } });
	}
	$('inspect').onclick = () => {
		if (inspecting) { stopInspecting(); return; }
		if (!state?.trusted || pointer < 0) { return; }
		inspecting = true;
		iframe.hidden = true;
		$('inspector').hidden = false;
		fitPreview();
		$('inspect').setAttribute('aria-pressed', 'true');
		$('pick').click();
		capture('open');
	};
	$('capture').onclick = () => capture('capture');
	for (const id of ['pick', 'interact']) {
		$(id).onclick = () => {
			interaction = id === 'interact';
			$('interact').setAttribute('aria-pressed', String(interaction));
			$('pick').setAttribute('aria-pressed', String(!interaction));
			$('shot').classList.toggle('interact', interaction);
		};
	}
	$('shot').onclick = event => {
		if (capturing) { return; }
		const bounds = $('shot').getBoundingClientRect();
		point = { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height };
		paint = undefined;
		$('note').value = '';
		capture(interaction ? 'click' : 'inspect', point);
	};
	$('paint').onchange = () => {
		if (capturing || !target) { return; }
		paint = $('paint').value;
		capture('style', { ...point, color: paint });
	};
	$('annotate').onclick = () => {
		if (!target || capturing) { return; }
		const changes = Object.entries(target.changes || {}).map(([k, v]) => k + ': ' + v).join('; ');
		const note = [label('element') + ' · ' + target.selector, JSON.stringify(target.text),
			changes || (paint && label('style') + ' ' + paint), $('note').value.trim()].filter(Boolean).join('\n');
		writeDraft(note);
	};
	function showCapture(data) {
		if (!inspecting) { return; }
		$('shot').src = data.image;
		$('snapshot').style.maxWidth = data.width + 'px';
		$('network').hidden = !data.network?.length;
		$('network').querySelector('span').textContent = String(data.network?.length || 0);
		$('network').querySelector('pre').textContent = (data.network || []).join('\n');
		$('console').textContent = data.logs.join('\n');
		$('console').hidden = !data.logs.length;
		target = data.element;
		$('pixelDiff').hidden = true;
		$('pixelResult').textContent = baseline ? label('savedBaseline') : '';
		$('addTest').disabled = !target?.path || target.path.length > 64 || checks.length >= 16;
		$('markShot').disabled = !target || !point;
		showTests(data.results);
		if (lastAction === 'scroll' || lastAction === 'open') { clearMarks(); }
		$('annotation').hidden = $('outline').hidden = !target;
		if (!target) { return; }
		$('ancestors').textContent = (target.parents || []).join(' › ');
		$('upNode').disabled = !target.parents?.length;
		$('computed').textContent = Object.entries(target.properties || {}).map(([k, v]) => k + ': ' + v).join('\n');
		$('children').replaceChildren(...(target.children || []).map((name, index) => {
			const control = node('button', '', name);
			control.onclick = () => capture('child', { index });
			return control;
		}));
		$('selector').textContent = target.selector;
		$('description').textContent = target.text + ' · ' + target.color;
		for (const [prop, key] of [['left', 'x'], ['top', 'y'], ['width', 'width'], ['height', 'height']]) {
			$('outline').style[prop] = (100 * target[key]) + '%';
		}
	}
	$('previewToggle').onclick = () => switchPreview(!split);
	$('closePreview').onclick = () => switchPreview(false);
	address.onkeydown = event => {
		if (event.key === 'Enter') { navigate(address.value.trim() || address.placeholder, true); }
	};
	$('back').onclick = () => navigate(history[--pointer], false);
	$('forward').onclick = () => navigate(history[++pointer], false);
	$('refresh').onclick = () => navigate(history[pointer], false);
	const reflectSidebar = () => $('collapse').setAttribute('aria-expanded', String(!document.body.classList.contains('collapsed')));
	new MutationObserver(reflectSidebar).observe(document.body, { attributes: true, attributeFilter: ['class'] });
	reflectSidebar();
	$('collapse').onclick = () => document.body.classList.toggle('collapsed');
	$('find').onclick = () => {
		$('filter').hidden = !$('filter').hidden;
		$('filter').value = '';
		if (!$('filter').hidden) { $('filter').focus(); }
		renderThreads();
	};
	$('filter').oninput = renderThreads;
	$('skillsButton').onclick = () => {
		$('shortcuts').hidden = !$('shortcuts').hidden;
		if (narrow()) { document.body.classList.add('collapsed'); }
	};
	for (const el of document.querySelectorAll('[data-task]')) {
		el.onclick = () => {
			$('shortcuts').hidden = true;
			prompt.value = el.dataset.task;
			send('cloudDraft', { id: state.id, prompt: prompt.value });
			resize();
			prompt.focus();
		};
	}
	for (const el of document.querySelectorAll('[data-action]')) {
		el.onclick = () => {
			if (el.dataset.action === 'new') {
				if (narrow()) { document.body.classList.add('collapsed'); }
				drafts.delete(state?.root);
				if (split) { switchPreview(false); }
				prompt.value = '';
				prompt.focus();
			}
			send(el.dataset.action);
		};
	}
	const menu = $('choices');
	let menuKind;
	let highlighted = 0;
	let mentionRequest = 0;
	let symbolTimer;
	let symbolTerm;
	let paths;
	const modes = { agent: 'agent', plan: 'plan', debug: 'debug', ask: 'read' };
	function closeMenu() {
		clearTimeout(symbolTimer);
		symbolTerm = undefined;
		menuKind = undefined;
		menu.hidden = true;
		menu.replaceChildren();
		$('mode').setAttribute('aria-expanded', 'false');
		$('checks').setAttribute('aria-expanded', 'false');
		prompt.removeAttribute('aria-activedescendant');
	}
	function highlight(index) {
		const options = menu.querySelectorAll('button');
		if (!options.length) { return; }
		highlighted = (index + options.length) % options.length;
		options.forEach((item, i) => item.setAttribute('aria-selected', String(highlighted === i)));
		prompt.setAttribute('aria-activedescendant', options[highlighted].id);
		options[highlighted].scrollIntoView({ block: 'nearest' });
	}
	function choices(kind, heading, items) {
		closeMenu();
		menuKind = kind;
		menu.hidden = false;
		if (kind !== 'files') { $(kind).setAttribute('aria-expanded', 'true'); }
		menu.setAttribute('aria-label', heading);
		menu.append(node('div', 'caption', heading));
		items.forEach((item, index) => {
			const el = button(item.name, '', () => {
				closeMenu();
				item.choose();
				prompt.focus();
			}, item.icon);
			el.setAttribute('role', 'option');
			el.id = 'choice-' + index;
			const text = node('span', 'option', item.name);
			if (item.hint) { text.append(node('small', '', item.hint)); }
			el.append(text);
			if (item.active) { el.append(icon('check')); }
			el.onpointermove = () => highlight(index);
			menu.append(el);
		});
		highlight(Math.max(0, items.findIndex(item => item.active)));
	}
	function showFiles() {
		const pos = prompt.selectionStart;
		const mention = prompt.value.slice(0, pos).match(/(?:^|\s)@([^\s@]*)$/);
		if (!mention || !state.trusted || !state.root) { closeMenu(); return; }
		if (mention[1].startsWith('#')) {
			const term = mention[1].slice(1);
			const id = String(++mentionRequest);
			choices('files', label(term ? 'loading' : 'symbols'), []);
			symbolTerm = term;
			if (term) { symbolTimer = setTimeout(() => send('symbols', { id, prompt: term }), 220); }
			return;
		}
		if (symbolTerm !== undefined) { closeMenu(); }
		if (!paths) {
			if (menuKind !== 'files') {
				choices('files', label('loading'), []);
				send('mentions', { id: String(++mentionRequest) });
			}
			return;
		}
		const entries = ['git', 'problems', 'docs'].map(kind => ({ name: label(kind), kind }));
		for (const thread of state.earlier || []) {
			entries.push({ name: label('thread') + ' · ' + thread.title, kind: 'thread', id: thread.id });
		}
		const folders = new Set();
		for (const path of paths) {
			const parts = path.split('/');
			for (let i = 1; i < parts.length; i++) { folders.add(parts.slice(0, i).join('/')); }
			if (!state.files.includes(path) && !state.extra?.includes(path)) {
				const image = /\.(png|jpe?g|webp)$/i.test(path);
				entries.push({ name: image ? label('image') + ' · ' + path : path, kind: image ? 'image' : 'file', path });
			}
		}
		for (const path of folders) { entries.push({ name: label('folder') + ' · ' + path + '/', kind: 'folder', path }); }
		const term = mention[1].toLowerCase();
		const filter = /^(file|folder|image):(.*)$/.exec(term);
		const matches = entries.filter(entry => filter
			? entry.kind === filter[1] && entry.path.toLowerCase().includes(filter[2])
			: entry.name.toLowerCase().includes(term) || entry.kind.startsWith(term)).slice(0, 60);
		choices('files', label(matches.length ? 'files' : 'noFiles'), matches.map(({ name, kind, id, path }) => ({
			name, icon: kind === 'folder' ? 'folder' : 'file', choose: () => {
				send(kind === 'file' ? 'mention' : 'extra', { path, kind, id });
				prompt.setRangeText('', pos - mention[1].length - 1, pos, 'end');
				send('cloudDraft', { id: state.id, prompt: prompt.value });
				resize();
			}
		})));
	}
	$('updateButton').onclick = () => { hub.close(); send('updates'); };
	$('mode').onclick = () => {
		if (menuKind === 'mode') { closeMenu(); return; }
		choices('mode', label('modeTitle'), Object.entries(modes).map(([mode, name]) => ({
			name: label(name), hint: label(name + 'Hint'), active: state.mode === mode,
			choose: () => send('mode', { mode })
		})));
	};
	$('checks').onclick = () => {
		if (menuKind === 'checks') { closeMenu(); return; }
		if (!['agent', 'debug'].includes(state.mode)) { toast(label('checkHint')); return; }
		choices('checks', label('test'), [{ name: label('isolated'), hint: 'Docker', icon: 'terminal', choose: () => send('isolate') }, ...state.checks.map(command => ({
			name: command, icon: 'terminal', choose: () => send('verify', { command })
		}))]);
	};
	document.addEventListener('pointerdown', event => {
		if (!menu.hidden && !event.target.closest('#choices,#mode,#checks')) { closeMenu(); }
	});
	document.addEventListener('keydown', event => {
		if (menu.hidden || event.isComposing || document.querySelector('dialog[open]')) { return; }
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			highlight(highlighted + (event.key === 'ArrowDown' ? 1 : -1));
		} else if (event.key === 'Escape') {
			closeMenu();
			prompt.focus();
		} else if (event.key === 'Enter' || event.key === 'Tab') {
			const choice = menu.querySelectorAll('button')[highlighted];
			if (choice) { choice.click(); } else { closeMenu(); }
		} else { return; }
		event.preventDefault();
		event.stopImmediatePropagation();
	}, true);
	prompt.oninput = () => {
		if (state?.trusted) { send('cloudDraft', { id: state.id, prompt: prompt.value }); }
		resize();
		if (menuKind !== 'files') { paths = undefined; }
		showFiles();
	};
	prompt.onkeydown = event => {
		if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && (!savedLook.chord || event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			if (state?.steerable && prompt.value.trim()) { $('steer').click(); }
			else if (!state?.busy) { submit(); }
		}
	};
	$('enqueue').onclick = () => {
		if (!state?.queueToken || !prompt.value.trim()) { return; }
		closeMenu();
		send('queue', { id: state.id, key: state.queueToken, prompt: prompt.value });
		prompt.focus();
	};
	$('steer').onclick = () => {
		if (state?.steerable && prompt.value.trim()) { send('steer', { id: state.id, prompt: prompt.value }); }
	};
	$('submit').onclick = submit;
	document.addEventListener('keydown', event => {
		if (event.key === 'Escape') {
			if (document.querySelector(':popover-open')) { return; }
			if (document.querySelector('dialog[open]')) { return; }
			if (!$('voiceBox').hidden) { resetVoice(); prompt.focus(); }
			else if (!$('webReturn').hidden) { dismissImport(); prompt.focus(); }
			else if (document.body.classList.contains('wide-browser')) { $('expandPreview').click(); }
			else if (narrow() && !document.body.classList.contains('collapsed')) { document.body.classList.add('collapsed'); }
			else if (view) {
				$('timelineTabs').querySelector('[aria-expanded="true"]').click();
			}
			else if (!$('shortcuts').hidden) { $('shortcuts').hidden = true; }
			else if (!$('filter').hidden) { $('find').click(); }
			else if (split) { switchPreview(false); }
			else if (!dock) { send('editor'); }
		}
	});
	let wasNarrow = narrow();
	window.addEventListener('resize', () => {
		if (narrow()) { document.body.classList.add('collapsed'); }
		else if (!dock && !split && !state?.panels?.length && !state?.coding && window.innerWidth > 960 && wasNarrow) { document.body.classList.remove('collapsed'); }
		wasNarrow = narrow();
		resize();
	});
	window.addEventListener('message', event => {
		if (event.origin !== window.origin || event.source === iframe.contentWindow) { return; }
		if (event.data?.type === 'symbols' && menuKind === 'files' && symbolTerm && event.data.id === String(mentionRequest)) {
			const term = symbolTerm;
			const pos = prompt.selectionStart;
			if (!prompt.value.slice(0, pos).endsWith('@#' + term)) { return; }
			const hits = event.data.hits;
			choices('files', label(hits.length ? 'symbols' : 'noFiles'), hits.map(({ path, symbol, line }) => ({
				name: symbol + ' · ' + path + ':' + line, icon: 'file', choose: () => {
					if (!prompt.value.slice(0, pos).endsWith('@#' + term)) { return; }
					send('extra', { kind: 'symbol', path, symbol, line });
					prompt.setRangeText('', pos - term.length - 2, pos, 'end');
					send('cloudDraft', { id: state.id, prompt: prompt.value });
					resize();
				}
			})));
			symbolTerm = term;
		}
		if (event.data?.type === 'mentions' && menuKind === 'files' && event.data.id === String(mentionRequest)) {
			paths = event.data.choices;
			showFiles();
		}
		if (event.data?.type === 'delegated') { hideAssignments(true); }
		if (event.data?.type === 'diff') { inspectChanges(event.data); }
		if (event.data?.type === 'draft' && panels.has(event.data.id)) {
			const scroll = panels.get(event.data.id).querySelector('.side-history');
			const entry = scroll.lastElementChild;
			if (entry) {
				const follow = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 40;
				const stream = entry.querySelector('.side-stream') || node('pre', 'side-stream');
				stream.textContent = event.data.text;
				if (!stream.isConnected) { entry.append(stream); }
				if (follow) { scroll.scrollTop = scroll.scrollHeight; }
			}
		}
		if (state?.trusted && event.data?.key && event.data.key === generation) {
			if (event.data.type === 'generated') { displayArt(event.data.png); }
			if (event.data.type === 'generationDone') { generation = undefined; $('generateArt').disabled = false; }
		}
		if (state?.trusted && event.data?.type === 'attachedPng' && attachment && event.data.key === attachment) {
			attachment = undefined;
			writeDraft(label('recreate'));
		}
		if (speechKey && event.data?.key === speechKey && state?.trusted) {
			if (event.data.type === 'listening') { $('voiceState').textContent = label('listening'); }
			if (event.data.type === 'transcript') {
				$('voiceRaw').value = [$('voiceRaw').value, event.data.text].filter(Boolean).join(' ');
				formatVoice();
			}
			if (event.data.type === 'speechDone') { speechKey = undefined; endSpeech(); formatVoice(); }
		}
		if (event.data?.type === 'capture') { showCapture(event.data); }
		if (event.data?.type === 'captureDone') { capturing = false; $('inspector').setAttribute('aria-busy', 'false'); }
		if (event.data?.type === 'settings' && !hub.open) { openHub(); }
		if (event.data?.type === 'browser' && !dock && state?.trusted) { switchPreview(true); address.focus(); }
		if (event.data?.type === 'history') { openHistory(); }
		if (event.data?.type === 'activeFile' && state?.trusted) { currentFile(event.data.path); }
		if (event.data?.type === 'chatResults') { showMatches(event.data); }
		if (event.data?.type === 'revealChat' && state?.trusted && state.id === event.data.id) {
			const section = $('conversation').querySelectorAll('.turn')[event.data.index];
			if (section) {
				section.scrollIntoView({block:'center'});
				section.classList.add('chat-found');
				setTimeout(()=>section.classList.remove('chat-found'),2500);
			}
		}
		if (event.data?.type === 'focus') { prompt.focus(); }
		if (event.data?.type === 'projectPrompt' && state?.trusted && state.id === event.data.id) {
			const {direct,text} = event.data;
			if (direct && prompt.value.split(/\s/,1)[0] !== direct) { return; }
			const rest = direct ? prompt.value.slice(direct.length).trimStart() : prompt.value;
			const draft = direct ? text + (rest ? '\n\n' + rest : '') : (rest ? rest + '\n\n' : '') + text;
			if (draft.length > 16000) { toast(label('tooLong')); return; }
			prompt.value = draft;
			resize();
			prompt.focus();
			send('cloudDraft', { id: state.id, prompt: draft });
			return;
		}
		if (event.data?.type === 'cloudDraft' && state?.trusted && state.id === event.data.id) {
			prompt.value = event.data.text;
			resize();
		}
		if ((event.data?.type === 'steered' || event.data?.type === 'queued') && state?.id === event.data.id && prompt.value === event.data.text) {
			prompt.value = '';
			resize();
		}
		if (event.data?.type === 'meter' && state?.trusted && state.busy && state.id === event.data.id && state.running === state.id) {
			const usage = $('conversation').querySelector('.turn:last-of-type > .usage');
			if (usage) { usage.textContent = event.data.text; }
		}
		if (event.data?.type === 'draft' && state?.id === event.data.id && state.running === state.id && state.busy) {
			const section = $('conversation').querySelector('.turn:last-of-type');
			if (section) {
				const draft = section.querySelector('.draft') || node('pre', 'draft');
				const scroll = $('messages');
				const follow = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 64;
				draft.textContent = event.data.text;
				if (!draft.isConnected) { section.append(draft); }
				draft.scrollTop = draft.scrollHeight;
				if (follow) { scroll.scrollTop = scroll.scrollHeight; }
			}
		}
		if (event.data?.type === 'state') { render(event.data); }
		if (event.data?.type === 'warning') { submitting = false; toast(event.data.message); }
	});
	document.body.classList.toggle('collapsed', narrow());
	updateNav();
	resize();
	if (!dock) { prompt.focus(); }
	send('ready');
})();
