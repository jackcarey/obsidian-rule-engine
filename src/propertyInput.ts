import type ObsidianRuleEnginePlugin from "main";
import { AbstractInputSuggest, setIcon, type Setting } from "obsidian";
import type { PropertyDef } from "types";

class PropertyNameSuggest extends AbstractInputSuggest<PropertyDef> {
    constructor(
        private plugin: ObsidianRuleEnginePlugin,
        private inputEl: HTMLInputElement,
        private properties: PropertyDef[],
        private onPick: (key: string) => void,
    ) {
        super(plugin.app, inputEl);
    }

    protected getSuggestions(query: string): PropertyDef[] {
        const q = query.trim().toLowerCase();
        // An exact name means nothing is being searched for, so keep the alternatives visible.
        if (!q || this.properties.some((p) => p.key.toLowerCase() === q)) {
            return this.properties;
        }
        return this.properties.filter((p) => p.key.toLowerCase().includes(q));
    }

    renderSuggestion(prop: PropertyDef, el: HTMLElement): void {
        const iconEl = el.createSpan({ cls: "ore-combobox-button-icon" });
        setIcon(iconEl, this.plugin.getPropertyIcon(prop.key, prop.type));
        el.createSpan({ text: prop.key });
        if (prop.key === this.inputEl.value) {
            setIcon(el.createSpan({ cls: "ore-combobox-button-icon" }), "check");
        }
    }

    selectSuggestion(prop: PropertyDef): void {
        this.setValue(prop.key);
        this.close();
        this.onPick(prop.key);
    }
}

/**
 * Free-text property name input with autofill. Unknown names are kept, since a
 * note may gain the property after the command is configured.
 */
export function addPropertyInput(
    setting: Setting,
    plugin: ObsidianRuleEnginePlugin,
    options: {
        value: string;
        placeholder: string;
        properties: PropertyDef[];
        onChange: (value: string) => void;
    },
): void {
    setting.addText((text) => {
        text.setPlaceholder(options.placeholder);
        text.setValue(options.value);
        text.onChange((value) => options.onChange(value.trim()));
        new PropertyNameSuggest(plugin, text.inputEl, options.properties, options.onChange);
    });
}
