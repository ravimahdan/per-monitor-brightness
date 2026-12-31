const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const St = imports.gi.St;
const Pango = imports.gi.Pango;
const Applet = imports.ui.applet;
const PopupMenu = imports.ui.popupMenu;
const Gettext = imports.gettext;
const uuid = 'per-monitor-brightness@local';
const Extension = imports.ui.extension;
function _require(relPath) {
    if (Extension.getCurrentExtension) {
        var Me = Extension.getCurrentExtension();
        return Me.imports[relPath];
    } else {
        return require(relPath);
    }
}
const AppletConstants = _require('./lib/appletConstants');
const { setInterval, clearInterval } = _require('./lib/mainloopTools');

// Translation support
Gettext.bindtextdomain(uuid, GLib.get_home_dir() + "/.local/share/locale")

function _(str) {
  return Gettext.dgettext(uuid, str);
}

/**
 * Popup menu containing one brightness slider for each connected monitor.
 */
var MonitorSliders = class MonitorSliders {
    constructor(applet, orientation) {
        this.applet = applet;
        this.useScreenTemp = false;
        this.rows = [];

        this.menu = new Applet.AppletPopupMenu(applet, orientation);
        this.menuManager = new PopupMenu.PopupMenuManager(applet);
        this.menuManager.addMenu(this.menu);

        const outputs = applet.getMenuOutputs();
        for (let output of outputs) this._add_row(output);
        if (outputs.length === 0)
            this.menu.addMenuItem(new PopupMenu.PopupMenuItem(_("No monitor found"), { reactive: false }));
    }

    _add_row(output) {
        let name = output.output_name;

        let header = new PopupMenu.PopupMenuItem(this.applet.get_output_label(output), { reactive: false });
        let percentage = new St.Label();
        header.addActor(percentage, { expand: true, span: -1, align: St.Align.END });
        this.menu.addMenuItem(header);

        let slider = new PopupMenu.PopupSliderMenuItem(0);
        slider.actor.set_style("min-width: 20em;");
        slider.connect('value-changed', (item, position) => {
            let min = this.applet.minimum_brightness;
            let value = Math.round(min + position * (this.applet.maximum_brightness - min));
            percentage.set_text(value + "%");
            this.applet.update_output_brightness(name, value);
        });
        this.menu.addMenuItem(slider);

        const row = { name, output, header, percentage, slider };
        this.rows.push(row);
        this._update_row(row);
    }

    reorder(outputs) {
        const byName = new Map(this.rows.map(row => [row.name, row]));
        const ordered = outputs.map(output => byName.get(output.output_name));
        if (ordered.some(row => !row) || ordered.every((row, i) => row === this.rows[i])) return;

        // Move each label with its slider, preserving the live signal connections.
        ordered.forEach((row, i) => {
            this.menu.box.set_child_at_index(row.header.actor, 2 * i);
            this.menu.box.set_child_at_index(row.slider.actor, 2 * i + 1);
        });
        this.rows = ordered;
    }

    updateLabels() {
        for (const row of this.rows) {
            row.header.label.set_text(this.applet.get_output_label(row.output));
        }
    }

    _update_row(row) {
        let min = this.applet.minimum_brightness;
        let range = this.applet.maximum_brightness - min;
        let value = this.applet.get_output_brightness(row.name);
        row.percentage.set_text(value + "%");
        row.slider.setValue(range > 0 ? (value - min) / range : 1);
    }

    update_items_brightness() {
        for (let row of this.rows) this._update_row(row);
    }

    refresh() {
        this.update_items_brightness();
    }

    toggle() {
        this.menu.toggle();
    }

    destroy() {
        this.menu.destroy();
    }
}






/**
 * Popup menu used in temperature mode, where xsct sets the same values on all monitors.
 */
var MenuSliders = class MenuSliders {
    constructor(applet, orientation) {
        this.applet = applet;
        this.orientation = orientation;
        this.useScreenTemp = applet.useScreenTemp;

        this.menu = new Applet.AppletPopupMenu(applet, this.orientation);
        this.section = new PopupMenu.PopupMenuSection();
        this.section_choices = new PopupMenu.PopupMenuSection();
        this.labels = {};
        this.sliders = {};
        this.brightness_key = _("Brightness");
        this.gamma_red_key = _("Red");
        this.gamma_green_key = _("Green");
        this.gamma_blue_key = _("Blue");
        this.temperature_key = _("Temperature");
        this.preset_items = [];

        this._init_menu();
        this._init_items();
        this._add_menu_to_applet();
    }

    _init_menu() {
        if (this.menu) {
            this.menu.addMenuItem(this.section);
            this.menu.addMenuItem(this.section_choices);
        }
    }

    _init_items() {
        this._init_items_brightness_active();
        if (this.useScreenTemp)
            this._init_items_temperature_active();
        else
            this._init_items_gamma_active();
        this._init_items_presets();
    }

    _init_items_presets() {
        this.section_choices.removeAll();
        this.preset_items = [];
        let displayShortcuts = this.applet.show_shortcuts_in_menu;
        var shortcut = "";
        if (this.applet.useScreenTemp) {
            for (let preset of this.applet.preset_list_temp) {
                if (preset.show) {
                    shortcut = "";
                    if (displayShortcuts && preset["shortcut"] && preset["shortcut"].length > 2) {
                        shortcut = preset["shortcut"].split("::")[0];
                        if (shortcut.length > 0) shortcut = "\n " + shortcut;
                    }
                    let menuItem = this.section_choices.addAction(preset["name"] + shortcut, () => {
                        this.applet.target_brightness = Math.min(Math.max(preset["brightness"], this.applet.minimum_brightness), this.applet.maximum_brightness);
                        this.applet.target_temperature = Math.min(Math.max(preset["temperature"], this.applet.minimum_temp), this.applet.maximum_temp);
                        let _interval = setInterval( () => {
                            if (this.applet.target_brightness === this.applet.brightness &&
                                this.applet.target_temperature ===  this.applet.screen_temp
                            ) {
                                clearInterval(_interval);
                                this.applet.save_last_values();
                            }
                            if (this.applet.smooth_duration === 0) {
                                this.applet.brightness = this.applet.target_brightness;
                                this.applet.screen_temp = this.applet.target_temperature;
                            } else {
                                this.applet.brightness += Math.sign(this.applet.target_brightness - this.applet.brightness);
                                let diff_temp = this.applet.target_temperature - this.applet.screen_temp;
                                if (Math.abs(diff_temp) < 10)
                                    this.applet.screen_temp += Math.sign(diff_temp);
                                else if (Math.abs(diff_temp) < 100)
                                    this.applet.screen_temp += 10 * Math.sign(diff_temp);
                                else if (Math.abs(diff_temp) < 1000)
                                    this.applet.screen_temp += 100 * Math.sign(diff_temp);
                                else
                                    this.applet.screen_temp += 1000 * Math.sign(diff_temp);
                            }

                            this.update_items_brightness();
                            this.update_items_temperature();
                            this.applet.update_xsct();
                            this.applet.update_tooltip();
                            this.applet.menu_sliders.update_preset_ornaments();
                        }, this.applet.smooth_duration);
                    });
                    menuItem.setOrnament(
                        PopupMenu.OrnamentType.DOT,
                        this.applet.brightness == preset["brightness"] && this.applet.screen_temp == preset["temperature"]
                    );
                    if (menuItem._ornament && menuItem._ornament.child) menuItem._ornament.child.reactive = false;
                    this.preset_items.push([preset, menuItem]);
                }
            }
        } else {
            for (let preset of this.applet.preset_list) {
                if (preset.show) {
                    shortcut = "";
                    if (displayShortcuts && preset["shortcut"] && preset["shortcut"].length > 2) {
                        shortcut = preset["shortcut"].split("::")[0];
                        if (shortcut.length > 0) shortcut = "\n " + shortcut;
                    }
                    let menuItem = this.section_choices.addAction(preset["name"] + shortcut, () => {
                        this.applet.target_brightness = Math.min(Math.max(preset["brightness"], this.applet.minimum_brightness), this.applet.maximum_brightness);
                        this.applet.target_gamma_red = Math.min(Math.max(preset["gamma_red"], this.applet.minimum_gamma), this.applet.maximum_gamma);
                        this.applet.target_gamma_green = Math.min(Math.max(preset["gamma_green"], this.applet.minimum_gamma), this.applet.maximum_gamma);
                        this.applet.target_gamma_blue = Math.min(Math.max(preset["gamma_blue"], this.applet.minimum_gamma), this.applet.maximum_gamma);
                        let _interval = setInterval( () => {
                            if (this.applet.target_brightness === this.applet.brightness &&
                                this.applet.target_gamma_red ===  this.applet.gamma_red &&
                                this.applet.target_gamma_green === this.applet.gamma_green &&
                                this.applet.target_gamma_blue === this.applet.gamma_blue
                            ) {
                                clearInterval(_interval);
                                this.applet.save_last_values();
                            }

                            if (this.applet.smooth_duration === 0) {
                                this.applet.brightness = this.applet.target_brightness;
                                this.applet.gamma_red = this.applet.target_gamma_red;
                                this.applet.gamma_green = this.applet.target_gamma_green;
                                this.applet.gamma_blue = this.applet.target_gamma_blue;
                            } else {
                                this.applet.brightness += Math.sign(this.applet.target_brightness - this.applet.brightness);
                                this.applet.gamma_red += Math.sign(this.applet.target_gamma_red - this.applet.gamma_red);
                                this.applet.gamma_green += Math.sign(this.applet.target_gamma_green - this.applet.gamma_green);
                                this.applet.gamma_blue += Math.sign(this.applet.target_gamma_blue - this.applet.gamma_blue);
                            }

                            this.update_items_brightness();
                            this.update_items_gamma_red();
                            this.update_items_gamma_green();
                            this.update_items_gamma_blue();
                            this.applet.update_xrandr();
                            this.applet.update_tooltip();
                            this.applet.menu_sliders.update_preset_ornaments();
                        }, this.applet.smooth_duration);
                    });
                    menuItem.setOrnament(
                        PopupMenu.OrnamentType.DOT,
                        this.applet.brightness == preset["brightness"] &&
                        this.applet.gamma_red == preset["gamma_red"] &&
                        this.applet.gamma_green == preset["gamma_green"] &&
                        this.applet.gamma_blue == preset["gamma_blue"]
                    );
                    if (menuItem._ornament && menuItem._ornament.child) menuItem._ornament.child.reactive = false;
                    this.preset_items.push([preset, menuItem]);
                }
            }
        }
        this.section_choices.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    update_preset_ornaments() {
        for (let [preset, item] of (this.preset_items || [])) {
            if (this.applet.useScreenTemp) {
                item.setOrnament(PopupMenu.OrnamentType.DOT,
                    this.applet.brightness == preset["brightness"] &&
                    this.applet.screen_temp == preset["temperature"]
                );
            } else {
                item.setOrnament(PopupMenu.OrnamentType.DOT,
                    this.applet.brightness == preset["brightness"] &&
                    this.applet.gamma_red == preset["gamma_red"] &&
                    this.applet.gamma_green == preset["gamma_green"] &&
                    this.applet.gamma_blue == preset["gamma_blue"]
                );
            }
        }
    }

    _init_items_brightness_active() {
        let active = this.applet.is_brightness_active();
        if(active) {
            this._init_items_brightness();
        }
    }

    _init_items_brightness() {
        this._init_label(this.brightness_key, this.applet.brightness);
        this._init_slider(this.brightness_key, this.on_brightness_slider_changed, this.applet.minimum_brightness,
                          this.applet.maximum_brightness, this.applet.brightness, 5);
        this.sliders[this.brightness_key].set_mark((100 - this.applet.minimum_brightness) / (this.applet.maximum_brightness - this.applet.minimum_brightness));
    }

    _init_label(key, value) {
        let label = this.add_label(key, this.get_description_text(key, value));
    }

    add_label(key, text){
        let label = new PopupMenu.PopupMenuItem(text, { reactive: false, style_class: "label-monospace" });
        label.label.clutter_text.set_markup(text);
        let fontdesc = Pango.font_description_from_string('monospace');
        label.label.clutter_text.set_font_description(fontdesc);
        label.label.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
        if (this.menu) this.menu.addMenuItem(label);
        this.labels[key] = label;
        return label;
    }

    set_label_text(key, value) {
        let label = this.labels[key];
        if (label == undefined) return;
        let text = this.get_description_text(key, value);
        label.label.clutter_text.set_markup(text);
        let fontdesc = Pango.font_description_from_string('monospace');
        label.label.clutter_text.set_font_description(fontdesc);
        label.label.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);

        this.labels[key] = label;
    }

    get_description_text(key, value) {
        return key + ": " + + value;
    }

    _init_slider(key, callback, min_value, max_value, value, step=1) {
        let zero_one_range_value = this.get_zero_one_range_value(min_value, max_value, value);
        let slider = this.add_slider(key, zero_one_range_value, min_value, max_value, step);
        slider.connect('value-changed', callback.bind(this));
    }

    get_zero_one_range_value(min_value, max_value, value) {
        value = this.get_range_value(min_value, max_value, value);
        let offset = min_value;
        let divisor = max_value - min_value;
        let mapped_value = value - offset;
        let value_zero_one_range = mapped_value / divisor;
        return value_zero_one_range;
    }

    get_range_value(min_value, max_value, value) {
        if(value < min_value) {
            return min_value;
        }
        if(value > max_value) {
            return max_value;
        }
        return value;
    }

    add_slider(key, zero_one_range_value, min_value, max_value, step) {
        let slider = new PopupMenu.PopupSliderMenuItem(zero_one_range_value);
        if (this.menu) this.menu.addMenuItem(slider);
        this.sliders[key] = slider;
        return slider;
    }

    on_brightness_slider_changed(source_event, value) {
        let mapped_value = this.get_slider_value(this.applet.minimum_brightness, this.applet.maximum_brightness, value);
        this.set_label_text(this.brightness_key, mapped_value);
        this.applet.update_brightness(mapped_value);
        this.update_preset_ornaments();
    }

    get_slider_value(min_value, max_value, value) {
        let offset = min_value;
        let multiplier = max_value - min_value;
        let value_zero_one_range = parseFloat(value);
        let mapped_value = Math.round(offset + value_zero_one_range * multiplier);
        return mapped_value;
    }

    _init_items_temperature_active() {
        let active = this.applet.useScreenTemp;
        if(active) {
            this._init_items_temperature();
        }
    }

    _init_items_temperature() {
        if (!this.applet.useScreenTemp) return;
        this._init_label(this.temperature_key, this.applet.screen_temp);
        this._init_slider(  this.temperature_key, this.on_temperature_slider_changed, this.applet.minimum_temp,
                            this.applet.maximum_temp, this.applet.screen_temp, 100);
        this.sliders[this.temperature_key].set_mark((6500 - this.applet.minimum_temp) / (this.applet.maximum_temp - this.applet.minimum_temp));
    }

    on_temperature_slider_changed(source_event, value) {
        let mapped_value = this.get_slider_value(this.applet.minimum_temp, this.applet.maximum_temp, value);
        mapped_value = Math.round(mapped_value / 100) * 100;
        this.set_label_text(this.temperature_key, mapped_value);
        this.applet.update_temperature(mapped_value);
        this.update_preset_ornaments();
    }

    _init_items_gamma_active() {
        let active = this.applet.is_gamma_active();
        if(active) {
            this._init_items_gamma();
        }
    }

    _init_items_gamma() {
        if (this.applet.useScreenTemp) return;
        this._init_items_gamma_red();
        this._init_items_gamma_green();
        this._init_items_gamma_blue();
    }

    _init_items_gamma_red() {
        if (this.applet.useScreenTemp) return;
        this._init_label(this.gamma_red_key, this.applet.gamma_red);
        this._init_slider(this.gamma_red_key, this.on_gamma_red_slider_changed, this.applet.minimum_gamma,
                          this.applet.maximum_gamma, this.applet.gamma_red);
    }

    on_gamma_red_slider_changed(source_event, value) {
        if (this.applet.useScreenTemp) return;
        let mapped_value = this.get_slider_value(this.applet.minimum_gamma, this.applet.maximum_gamma, value);
        this.set_label_text(this.gamma_red_key, mapped_value);
        this.applet.update_gamma_red(mapped_value);
        this.update_preset_ornaments();
    }

    _init_items_gamma_green() {
        if (this.applet.useScreenTemp) return;
        this._init_label(this.gamma_green_key, this.applet.gamma_green);
        this._init_slider(this.gamma_green_key, this.on_gamma_green_slider_changed, this.applet.minimum_gamma,
                          this.applet.maximum_gamma, this.applet.gamma_green);
    }

    on_gamma_green_slider_changed(source_event, value) {
        if (this.applet.useScreenTemp) return;
        let mapped_value = this.get_slider_value(this.applet.minimum_gamma, this.applet.maximum_gamma, value);
        this.set_label_text(this.gamma_green_key, mapped_value);
        this.applet.update_gamma_green(mapped_value);
        this.update_preset_ornaments();
    }

    _init_items_gamma_blue() {
        if (this.applet.useScreenTemp) return;
        this._init_label(this.gamma_blue_key, this.applet.gamma_blue);
        this._init_slider(this.gamma_blue_key, this.on_gamma_blue_slider_changed, this.applet.minimum_gamma,
                          this.applet.maximum_gamma, this.applet.gamma_blue);
    }

    on_gamma_blue_slider_changed(source_event, value) {
        if (this.applet.useScreenTemp) return;
        let mapped_value = this.get_slider_value(this.applet.minimum_gamma, this.applet.maximum_gamma, value);
        this.set_label_text(this.gamma_blue_key, mapped_value);
        this.applet.update_gamma_blue(mapped_value);
        this.update_preset_ornaments();
    }

    _add_menu_to_applet() {
        this.menuManager = new PopupMenu.PopupMenuManager(this.applet);
        if (this.menu) this.menuManager.addMenu(this.menu);
    }

    update_items_temperature() {
        if (!this.applet.useScreenTemp) return;
        let active = this.applet.useScreenTemp;
        if(active) {
            let zero_one_range_value = this.get_zero_one_range_value(this.applet.minimum_temp,
                                                                     this.applet.maximum_temp,
                                                                     this.applet.screen_temp);
            this.set_slider_value(this.temperature_key, zero_one_range_value);
            this.set_label_text(this.temperature_key, this.applet.screen_temp);
        }
    }

    update_items_brightness() {
        let active = this.applet.is_brightness_active();
        if(active) {
            this.applet.brightness = this.applet.get_range_value(this.applet.minimum_brightness,
                                                                 this.applet.maximum_brightness,
                                                                 this.applet.brightness);
            let zero_one_range_value = this.get_zero_one_range_value(this.applet.minimum_brightness,
                                                                     this.applet.maximum_brightness,
                                                                     this.applet.brightness);
            this.set_slider_value(this.brightness_key, zero_one_range_value);
            this.set_label_text(this.brightness_key, this.applet.brightness);
        }
    }

    set_slider_value(key, zero_one_range_value) {
        let slider = this.sliders[key];
        if (slider == undefined) {
            this.applet.on_preset_reload_button_clicked();
            return
        }
        slider.setValue(zero_one_range_value);
    }

    update_items_gamma_red() {
        if (this.applet.useScreenTemp) return;
        let active = this.applet.is_gamma_active();
        if(active && this.gamma_red_key && this.sliders[this.gamma_red_key]) {
            let zero_one_range_value = this.get_zero_one_range_value(this.applet.minimum_gamma,
                                                                     this.applet.maximum_gamma,
                                                                     this.applet.gamma_red);
            this.set_slider_value(this.gamma_red_key, zero_one_range_value);
            this.set_label_text(this.gamma_red_key, this.applet.gamma_red);
            this.sliders[this.gamma_red_key].set_mark((100 - this.applet.minimum_gamma) / (this.applet.maximum_gamma - this.applet.minimum_gamma));
        }
    }

    update_items_gamma_green() {
        if (this.applet.useScreenTemp) return;
        let active = this.applet.is_gamma_active();
        if(active && this.gamma_green_key && this.sliders[this.gamma_green_key]) {
            let zero_one_range_value = this.get_zero_one_range_value(this.applet.minimum_gamma,
                                                                     this.applet.maximum_gamma,
                                                                     this.applet.gamma_green);
            this.set_slider_value(this.gamma_green_key, zero_one_range_value);
            this.set_label_text(this.gamma_green_key, this.applet.gamma_green);
            this.sliders[this.gamma_green_key].set_mark((100 - this.applet.minimum_gamma) / (this.applet.maximum_gamma - this.applet.minimum_gamma));
        }
    }

    update_items_gamma_blue() {
        if (this.applet.useScreenTemp) return;
        let active = this.applet.is_gamma_active();
        if(active && this.gamma_blue_key && this.sliders[this.gamma_blue_key]) {
            let zero_one_range_value = this.get_zero_one_range_value(this.applet.minimum_gamma,
                                                                     this.applet.maximum_gamma,
                                                                     this.applet.gamma_blue);
            this.set_slider_value(this.gamma_blue_key, zero_one_range_value);
            this.set_label_text(this.gamma_blue_key, this.applet.gamma_blue);
            this.sliders[this.gamma_blue_key].set_mark((100 - this.applet.minimum_gamma) / (this.applet.maximum_gamma - this.applet.minimum_gamma));
        }
    }

    remove() {
        if (this.menu) this.menuManager.removeMenu(this.menu);
    }

    open() {
        if (this.menu) this.menu.open();
    }

    close() {
        if (this.menu) this.menu.close();
    }

    toggle() {
        if (this.menu) this.menu.toggle();
    }

    refresh() {
        this._init_items_presets();
    }

    destroy() {
        if (this.menu) this.menu.destroy();
        this.menu = null;
    }

}
