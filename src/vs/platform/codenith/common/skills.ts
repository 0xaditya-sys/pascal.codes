/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { t } from './labels.js';

export interface Skill {
	name: string;
	instructions: string;
	tools?: string[];
}

export interface PluginCommand {
	name: string;
	wasm: string;
}

export interface SkillPlugin {
	commands?: PluginCommand[];
	name: string;
	skills: Skill[];
}

export interface LibraryEntry {
	plugin: SkillPlugin;
	enabled: boolean;
	custom?: boolean;
}

/** Parse the manifest without running code. A tool list restricts the live catalog and cannot grant execution rights. */
export function readPlugin(raw: string): SkillPlugin {
	const invalid = () => new Error(t("Invalid plugin. Use a name and 1–12 distinct skills or WebAssembly commands."));
	if (raw.length > 32000) { throw invalid(); }
	let plugin: SkillPlugin;
	try { plugin = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { throw invalid(); }
	const valid = (name: string) => typeof name === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u.test(name) && name === name.trim();
	if (!plugin || !valid(plugin.name) || Object.keys(plugin).some(key => !['name', 'skills', 'commands'].includes(key))) { throw invalid(); }
	if (plugin.skills === undefined) { plugin.skills = []; }
	const commands = plugin.commands === undefined ? [] : plugin.commands;
	if (!Array.isArray(plugin.skills) || !Array.isArray(commands) || !plugin.skills.length && !commands.length ||
		plugin.skills.length + commands.length > 12) { throw invalid(); }
	const seen = new Set<string>();
	for (const command of commands) {
		if (!command || !valid(command.name) || seen.has(command.name.toLowerCase()) || Object.keys(command).length !== 2 ||
			typeof command.wasm !== 'string' || !/^AGFzbQEAAA[A-Za-z0-9+/]+={0,2}$/.test(command.wasm) ||
			command.wasm.length % 4 || command.wasm.length > 24000) { throw invalid(); }
		seen.add(command.name.toLowerCase());
	}
	for (const skill of plugin.skills) {
		if (!skill || !valid(skill.name) || seen.has(skill.name.toLowerCase()) ||
			Object.keys(skill).some(key => !['name', 'instructions', 'tools'].includes(key)) ||
			typeof skill.instructions !== 'string' || !skill.instructions.trim() || skill.instructions.length > 4000 ||
			(skill.tools !== undefined && (!Array.isArray(skill.tools) || skill.tools.length > 20 ||
				skill.tools.some(tool => typeof tool !== 'string' || !/^[^/\x00-\x1f]{1,100}\/[^/\x00-\x1f]{1,100}$/.test(tool))))) {
			throw invalid();
		}
		seen.add(skill.name.toLowerCase());
	}
	return plugin;
}

/** Restore only validated snapshots. Project files are never discovered or installed automatically. */
export function loadLibrary(raw: string): LibraryEntry[] {
	try {
		const items: LibraryEntry[] = JSON.parse(raw);
		if (!Array.isArray(items) || items.length > 32) { return []; }
		return items.map(item => ({ plugin: readPlugin(JSON.stringify(item.plugin)), enabled: item.enabled === true, custom: item.custom === true }));
	} catch { return []; }
}

export function permittedTools<T extends { server: string; name: string }>(catalog: T[], skill?: Skill): T[] {
	return catalog.filter(tool => !skill?.tools || skill.tools.includes(tool.server + '/' + tool.name)).slice(0, 20);
}
