import {
	App,
	Editor,
	MarkdownView,
	Plugin,
	PluginSettingTab,
	Setting,
	debounce,
	TFile,
	Notice,
} from 'obsidian';

// Helper to safely escape regex characters so keywords like "C++" don't crash the search
function escapeRegExp(string: string) {
	return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface KeywordMapping {
	keyword: string;
	value: string;
}

interface PropertyGroup {
	propertyName: string;
	mappings: KeywordMapping[];
}

interface AutoTagSettings {
	propertyGroups: PropertyGroup[];
}

const DEFAULT_SETTINGS: AutoTagSettings = {
	propertyGroups: [
		{
			propertyName: 'tags',
			mappings: [{ keyword: 'shower', value: 'routine' }],
		},
		{
			propertyName: 'topics',
			mappings: [{ keyword: 'project', value: 'work' }],
		},
	],
};

export default class AutoTagPlugin extends Plugin {
	settings!: AutoTagSettings;
	// We pre-compile all regexes for performance
	parsedMappings: {
		keywordRegex: RegExp;
		propertyName: string;
		value: string;
	}[] = [];

	async onload() {
		await this.loadSettings();
		this.parseKeywords();

		this.addSettingTab(new AutoTagSettingTab(this.app, this));

		const debouncedCheck = debounce(
			(editor: Editor, view: MarkdownView) => {
				this.checkEditorForKeywords(editor, view);
			},
			1500,
			true,
		);

		this.registerEvent(
			this.app.workspace.on('editor-change', (editor, info) => {
				if (info instanceof MarkdownView) {
					debouncedCheck(editor, info);
				}
			}),
		);
	}

	parseKeywords() {
		this.parsedMappings = [];

		for (const group of this.settings.propertyGroups) {
			const propName = group.propertyName.trim();
			if (!propName) continue;

			for (const mapping of group.mappings) {
				const keyword = mapping.keyword.trim().toLowerCase();
				let val = mapping.value.trim();

				if (keyword && val) {
					// Strip '#' from the start if it is the default tags property
					if (propName === 'tags' && val.startsWith('#')) {
						val = val.substring(1);
					}

					const regex = new RegExp(
						`\\b${escapeRegExp(keyword)}\\b`,
						'i',
					);
					this.parsedMappings.push({
						keywordRegex: regex,
						propertyName: propName,
						value: val,
					});
				}
			}
		}
	}

	async checkEditorForKeywords(editor: Editor, view: MarkdownView) {
		const file = view.file;
		if (!file) return;

		const text = editor.getValue().toLowerCase();
		// A dictionary to track which property needs which new values
		const updates = new Map<string, string[]>();

		for (const mapObj of this.parsedMappings) {
			if (mapObj.keywordRegex.test(text)) {
				if (!updates.has(mapObj.propertyName)) {
					updates.set(mapObj.propertyName, []);
				}
				updates.get(mapObj.propertyName)!.push(mapObj.value);
			}
		}

		if (updates.size > 0) {
			await this.updateFrontmatter(file, updates);
		}
	}

	async updateFrontmatter(file: TFile, updates: Map<string, string[]>) {
		await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
			let changed = false;

			for (const [propName, newValues] of updates.entries()) {
				// Initialize the property array if it doesn't exist
				if (!frontmatter[propName]) {
					frontmatter[propName] = [];
				}

				let currentValues: string[] = [];
				if (Array.isArray(frontmatter[propName])) {
					currentValues = frontmatter[propName];
				} else if (typeof frontmatter[propName] === 'string') {
					currentValues = frontmatter[propName]
						.split(',')
						.map((t: string) => t.trim());
				}

				// Add values that aren't already in the list
				for (const val of newValues) {
					if (!currentValues.includes(val)) {
						currentValues.push(val);
						changed = true;
					}
				}

				// Apply changes back to frontmatter
				if (changed) {
					frontmatter[propName] = currentValues;
				}
			}

			if (changed) {
				new Notice('Note properties updated with Tag Handler plugin.');
			}
		});
	}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			await this.loadData(),
		);

		// MIGRATION: Convert old settings format to new dynamic property groups
		if (
			(this.settings as any).tagMappings ||
			(this.settings as any).listMappings
		) {
			const oldSettings = this.settings as any;
			this.settings.propertyGroups = [];

			if (oldSettings.tagMappings && oldSettings.tagMappings.length > 0) {
				this.settings.propertyGroups.push({
					propertyName: 'tags',
					mappings: oldSettings.tagMappings,
				});
			}

			if (
				oldSettings.listMappings &&
				oldSettings.listMappings.length > 0
			) {
				this.settings.propertyGroups.push({
					propertyName: oldSettings.listPropertyName || 'topics',
					mappings: oldSettings.listMappings,
				});
			}

			// Clean up old keys
			delete oldSettings.tagMappings;
			delete oldSettings.listMappings;
			delete oldSettings.listPropertyName;

			await this.saveSettings();
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

class AutoTagSettingTab extends PluginSettingTab {
	plugin: AutoTagPlugin;

	constructor(app: App, plugin: AutoTagPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		// Inject dynamic CSS to stretch fields
		const style = containerEl.createEl('style');
		style.textContent = `
            /* Ensure the control container takes up the whole row */
            .tag-handler-stretch .setting-item-control {
                width: 100% !important;
                display: flex !important;
                gap: 10px !important;
                align-items: center !important;
            }
            
            /* Tell the text input wrappers to consume all empty space */
            .tag-handler-stretch .setting-item-control > * {
                flex-grow: 1 !important;
            }
            
            /* Force the text inputs to expand to the edges of their wrappers */
            .tag-handler-stretch .setting-item-control input[type="text"] {
                width: 100% !important;
            }
            
            /* Strictly prevent the trashcan button from stretching */
            .tag-handler-stretch .setting-item-control .clickable-icon {
                flex-grow: 0 !important;
                flex-shrink: 0 !important;
                width: auto !important;
            }
        `;

		containerEl.createEl('h2', { text: 'Tag Handler Settings' });
		containerEl.createEl('p', {
			text: 'Create groups for any frontmatter property (like tags, topics, or projects) and map keywords to them.',
			cls: 'setting-item-description',
		});

		this.plugin.settings.propertyGroups.forEach((group, groupIndex) => {
			containerEl.createEl('h3', {
				text:
					group.propertyName === 'tags'
						? '🏷️ Tags Property'
						: `📋 "${group.propertyName || 'Unnamed'}" Property`,
			});

			// Input to rename the target YAML property
			new Setting(containerEl)
				.setName('Target Property Name')
				.setDesc('The YAML frontmatter key this group updates.')
				.addText((text) =>
					text
						.setPlaceholder('e.g. tags, topics, projects')
						.setValue(group.propertyName)
						.onChange(async (value) => {
							this.plugin.settings.propertyGroups[
								groupIndex
							].propertyName = value;
							await this.plugin.saveSettings();
							this.plugin.parseKeywords();
						}),
				)
				.addExtraButton((btn) =>
					btn
						.setIcon('trash')
						.setTooltip('Delete entire property group')
						.onClick(async () => {
							this.plugin.settings.propertyGroups.splice(
								groupIndex,
								1,
							);
							await this.plugin.saveSettings();
							this.plugin.parseKeywords();
							this.display();
						}),
				);

			// Rows for each keyword mapping inside the group
			group.mappings.forEach((mapping, mappingIndex) => {
				const row = new Setting(containerEl)
					.setClass('tag-handler-stretch')
					.addText((text) =>
						text
							.setPlaceholder('Keyword (e.g. shower)')
							.setValue(mapping.keyword)
							.onChange(async (v) => {
								this.plugin.settings.propertyGroups[
									groupIndex
								].mappings[mappingIndex].keyword = v;
								await this.plugin.saveSettings();
								this.plugin.parseKeywords();
							}),
					)
					.addText((text) =>
						text
							.setPlaceholder('Value (e.g. routine)')
							.setValue(mapping.value)
							.onChange(async (v) => {
								this.plugin.settings.propertyGroups[
									groupIndex
								].mappings[mappingIndex].value = v;
								await this.plugin.saveSettings();
								this.plugin.parseKeywords();
							}),
					)
					.addExtraButton((btn) =>
						btn
							.setIcon('trash')
							.setTooltip('Delete mapping')
							.onClick(async () => {
								this.plugin.settings.propertyGroups[
									groupIndex
								].mappings.splice(mappingIndex, 1);
								await this.plugin.saveSettings();
								this.plugin.parseKeywords();
								this.display();
							}),
					);

				row.infoEl.remove();
			});

			// Button to add a new mapping row to the current group
			new Setting(containerEl).addButton((btn) =>
				btn.setButtonText('+ Add Mapping').onClick(async () => {
					this.plugin.settings.propertyGroups[
						groupIndex
					].mappings.push({ keyword: '', value: '' });
					await this.plugin.saveSettings();
					this.display();
				}),
			);

			containerEl.createEl('hr');
		});

		// Global button to create a brand new Property Group
		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText('+ Add New Property Type')
				.setCta()
				.onClick(async () => {
					this.plugin.settings.propertyGroups.push({
						propertyName: 'new_property',
						mappings: [{ keyword: '', value: '' }],
					});
					await this.plugin.saveSettings();
					this.display();
				}),
		);
	}
}
