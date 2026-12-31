/**
  ____       _       _     _
 |  _ \     (_)     | |   | |
 | |_) |_ __ _  __ _| |__ | |_ _ __   ___  ___ ___
 |  _ <| '__| |/ _` | '_ \| __| '_ \ / _ \/ __/ __|
 | |_) | |  | | (_| | | | | |_| | | |  __/\__ \__ \
 |____/|_|  |_|\__, |_| |_|\__|_| |_|\___||___/___/
      | |       __/ |
   ___| |_ ___ |___/
  / _ \ __/ __|
 |  __/ || (__ _ _ _
  \___|\__\___(_|_|_)

*/

const Applet = imports.ui.applet;
const ModalDialog = imports.ui.modalDialog;
const St = imports.gi.St;
const Clutter = imports.gi.Clutter;
const Settings = imports.ui.settings;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Main = imports.ui.main;
const Gettext = imports.gettext;
const PopupMenu = imports.ui.popupMenu;
const Util = imports.misc.util;
const Extension = imports.ui.extension;
function _require(relPath) {
    if (Extension.getCurrentExtension) {
        var Me = Extension.getCurrentExtension();
        return Me.imports[relPath];
    } else {
        return require(relPath);
    }
}

const uuid = "per-monitor-brightness@local";

var { find_program_in_path } = _require('./lib/findProgramInPath');
const { parseScreenOutputs } = _require('./lib/outputs');
var SunCalc = _require('./lib/cxSuncalc');
var AppletGui = _require('./lib/appletGui');
var AppletConstants = _require('./lib/appletConstants');
var Values = _require('./lib/values');
var TempValues = _require('./lib/tempValues');
var {
  timeout_add_seconds,
  setInterval,
  clearInterval,
  setTimeout,
  clearTimeout,
  remove_all_sources
} = _require('./lib/mainloopTools');

const MinXrandrVersion = 1.4;
const MinRandrVersion = 1.2;

// Translation support
Gettext.bindtextdomain(uuid, GLib.get_user_data_dir() + "/locale")

function _(str) {
  return Gettext.dgettext(uuid, str);
}

const TR_BRIGHTNESS = _("Brightness");
const TR_RED = _("Red");
const TR_GREEN = _("Green");
const TR_BLUE = _("Blue");
const TR_SUNRISE = _("Sunrise");
const TR_SUNSET = _("Sunset");
const TR_TEMPERATURE = _("Temperature");

let dummy = _("Standard values");
dummy = _("Day-time comfort");
dummy = _("Night-time comfort");
dummy = _("All values at maximum");

var MAX_TR_LENGTH = TR_TEMPERATURE.length;
for (let tr of [TR_BRIGHTNESS, TR_RED, TR_GREEN, TR_BLUE, TR_SUNRISE, TR_SUNSET]) {
    if (tr.length > MAX_TR_LENGTH) MAX_TR_LENGTH = tr.length;
}

var BrightnessAndGamma = class BrightnessAndGamma extends Applet.IconApplet {
    constructor(metadata, orientation, panel_height, instance_id) {
        super(orientation, panel_height, instance_id);

        this.setAllowedLayout(Applet.AllowedLayout.BOTH);
        this.panel_orientation = orientation;
        this.applet_directory = metadata.path;
        this.is_running = true;

        // Brightness shared by all monitors, and the values of monitors that were set individually:
        this._brightness = 100;
        this.output_brightness = {};
        this._xrandr_running = false;
        this._xrandr_pending = false;
        this._removed = false;
        this._monitors_changed_id = 0;
        this._monitors_changed_timeout = 0;

        this.suncalc = new SunCalc.sunCalc();

        this._periodicTimers = [];

        this.last_resume_date = "";
        this._last_period = "";

        this.isInFullscreenMode = false;


        this.last_values_string = "";
        this.last_values_string_temp = "";
        this.settings = new Settings.AppletSettings(this, metadata.uuid, instance_id);
        this.gsettings = Gio.Settings.new("org.cinnamon.settings-daemon.plugins.color");
        this._bind_settings();

        this.xsct_name = "xsct";
        this.xrandr_name = "xrandr";
        this.randr_name = "RandR";
        this.Paths = {};
        this.Paths[`${this.randr_name}`] = (this.paths_randr == "null") ? null : this.paths_randr;
        this.Paths[`${this.xrandr_name}`] = (this.paths_xrandr == "null") ? null : this.paths_xrandr;
        this.Paths[`${this.xsct_name}`] = (this.paths_xsct == "null") ? null : this.paths_xsct;
        this.populate_Paths().then(() => {
            if (this._removed) return;
            this.paths_xrandr = "" + this.Paths[`${this.xrandr_name}`];
            this.xsct_is_present = this._xsct_available();
            this.paths_xsct = "" + this.Paths[`${this.xsct_name}`];
            this.paths_randr = "" + this.Paths[`${this.randr_name}`];
        }).catch(e => {global.log("populate_Paths() error: " + e)});

        this.on_gui_icon_changed();

        this._clipboard = St.Clipboard.get_default();

        this.bagaShortcuts = [];
        this.screen_outputs = {};
        this.menu_sliders = null;
        this.file_schema = "file://";
        this.home_shortcut = "~";

        this.xrandr_regex = new RegExp(this.xrandr_name, "i");
        this.randr_regex = new RegExp(this.randr_name, "i");
        this.version_regex = new RegExp("[0-9]+[\.][0-9]+","i");
        this.number_regex = new RegExp("[0-9]+","");

        this.gamma_separator = ":";
        this.output_indexes_separator = "^";

        this.screen_name = "";
        this.output_indexes = [];
        this.brightness = this.maximum_brightness;
        this.gamma_red = this.maximum_gamma;
        this.gamma_green = this.maximum_gamma;
        this.gamma_blue = this.maximum_gamma;
        this.target_brightness = this.maximum_brightness;
        this.target_gamma_red = this.maximum_gamma;
        this.target_gamma_green = this.maximum_gamma;
        this.target_gamma_blue = this.maximum_gamma;
        this.target_temperature = 6500;
        let _to = setTimeout(() => {
                clearTimeout(_to);
                this._init_dependencies_satisfied();
                this.sunrise_sunset();
            },
            1000
        );
    }

    async populate_Paths() {
        for (let program of [this.xrandr_name, this.xsct_name, this.randr_name]) {
            await find_program_in_path(program).then((result) => {this.Paths[program] = result});
        }
    }

    on_geoip_button_clicked() {
        Util.spawnCommandLineAsyncIO("", (stdout, stderr, exitCode) => {
            if (!this._removed && exitCode === 0) {
                const [lat, lon] = stdout.trim().split(" ");
                this.geolat = "" + lat;
                this.geolon = "" + lon;
            }
        }, { argv: ["python3", this.applet_directory + "/scripts/geo.py"] });
    }

    detect_resume() {
        if (this.resume_detect_method == null) return;
        if (this.last_resume_date == undefined) {
            this.last_resume_date = "";
            return
        }
        let method = this.resume_detect_method;
        if (method === "none")  return;
        Util.spawnCommandLineAsyncIO("", (stdout, stderr, exitCode) => {
            if (!this._removed && exitCode === 0) {
                const _last_resume_date = "" + stdout;
                if (this.last_resume_date != _last_resume_date) {
                    this.last_resume_date = _last_resume_date;
                    this.on_preset_reload_button_clicked();
                }
            }
        }, { argv: ["bash", this.applet_directory + "/scripts/detect-resume.sh", method] });
    }

    sunrise_sunset() {
        var lat, lon;
        if (this.use_geoip_values) {
            lat = parseFloat(this.geolat);
            lon = parseFloat(this.geolon);
        } else {
            let schedule_mode = this.gsettings.get_string("night-light-schedule-mode");
            if (schedule_mode == "manual") {
                let _sunset = this.gsettings.get_value("night-light-schedule-from").unpack(); // type (d)
                let _sunrise = this.gsettings.get_value("night-light-schedule-to").unpack(); // type (d)
                this.sunrise = Math.round(_sunrise * 4)/4;
                this.sunset = Math.round(_sunset * 4)/4;
                return [this.sunrise, this.sunset];
            }
            [lat, lon] = this.gsettings.get_value("night-light-last-coordinates").unpack(); // type (dd)
            lat = lat.unpack(); // type (d)
            lon = lon.unpack(); // type (d)
        }

        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
          this.sunrise = 6;
          this.sunset = 20;
        } else {
          try {
            var times = this.suncalc.getTimes(new Date(), lat, lon);
            this.sunrise = parseInt(times.sunrise.getHours()) + parseInt(times.sunrise.getMinutes()) / 60;
            this.sunset = parseInt(times.sunset.getHours()) + parseInt(times.sunset.getMinutes()) / 60;
            //~ global.log("this.sunrise: " + this.sunrise + " - this.sunset: " + this.sunset);
          } catch(e) {
            global.logError("cxSuncalc library doesn't work!!! " + e);
            let _sunset = this.gsettings.get_value("night-light-schedule-from").unpack(); // type (d)
            let _sunrise = this.gsettings.get_value("night-light-schedule-to").unpack(); // type (d)
            this.sunrise = Math.round(_sunrise * 4)/4;
            this.sunset = Math.round(_sunset * 4)/4;
            return [this.sunrise, this.sunset];
          }
        }
        this.sunrise = Math.round(this.sunrise * 4)/4;
        this.sunset = Math.round(this.sunset * 4)/4;
        return [this.sunrise, this.sunset];
    }

    frac_to_h_m(fraction) {
        let hours = Math.trunc(fraction);
        let minutes = Math.trunc((fraction - hours) * 60);
        if (hours < 10)
            hours = "0" + hours.toString();
        else
            hours = hours.toString();
        if (minutes < 10)
            minutes = "0" + minutes.toString();
        else
            minutes = minutes.toString();
        return hours + ":" + minutes;
    }

    _init_dependencies_satisfied() {
        let satisfied = this._check_dependencies();
        if(satisfied) {
            this._run_dependencies_satisfied();
        }
    }

    _check_dependencies() {
        return this._check_xrandr() && this._check_randr() && this._check_xsct();
    }

    _check_xrandr() {
        let xrandr_satisfied = this._xrandr_available();
        return xrandr_satisfied;
    }

    _xrandr_available() {
        return this.Paths[`${this.xrandr_name}`] != null;
    }

    _check_xsct() {
        if (this.gamma_or_temp != "temp") return true;
        let xsct_satisfied = this._xsct_available();
        if (!xsct_satisfied) {
            let dependencies = this._get_dependencies(this.xsct_name, "");
            this._show_dialog_dependencies(dependencies);
            return false;
        }
        return true;
    }

    _xsct_available() {
        return this.Paths[`${this.xsct_name}`] != null;
    }

    get_line_or_empty_string(lines, regex) {
        for(let line of lines) {
            if(regex.test(line)) {
                return line;
            }
        }
        return "";
    }

    _get_dependencies(dependency, min_version) {
        return ">= " + dependency + " " + min_version;
    }

    _show_dialog_dependencies(dependencies) {
        let dialog_message = uuid + "\n\n" + _("The following packages were not found:") + "\n\n" +
                             dependencies + "\n\n" + _("Please install the above packages to use the applet");
        let dialog = new ModalDialog.NotifyDialog(dialog_message);
        dialog.open();
    }

    _check_randr() {
        return this.Paths[`${this.randr_name}`] != null || this.Paths[`${this.xrandr_name}`] != null;
    }

    _run_dependencies_satisfied() {
        this._list_screen_outputs(() => this._run_outputs_listed());
    }

    _run_outputs_listed() {
        this._connect_signals();
        this._init_values();
        this.set_connected_screen();
        this._init_preset_shortcuts();
        this._update_at_startup();
        this._init_menu_sliders();
        this._init_gui();
        this.update_tooltip();

        if (this.is_running && this.save_every > 0) this.save_last_values();
        this._scheduleTimers();
    }

    _bind_settings() {
        this.settings.bind("follow-system-theme", "follow_system_theme", this.on_gui_icon_changed);
        for(let [property_name, callback] of [
                        ["paths_xsct", null],
                        ["paths_xrandr", null],
                        ["paths_randr", null],
                        ["xsct_is_present", null],
                        ["disable_nightmode", this.on_disable_nightmode_changed],
                        ["smooth_duration", null],
                        ["apply_startup", null],
                        ["apply_every", this._scheduleTimers],
                        ["all100OnFullscreen", null],
                        ["apply_changing_monitors", null],
                        ["save_every", this._scheduleTimers],
                        ["update_scroll", null],
                        ["scroll_step", null],
                        ["geolon", this.sunrise_sunset],
                        ["geolat", this.sunrise_sunset],
                        ["use_geoip_values", this.sunrise_sunset],
                        ["brightness_up_shortcut", this.on_shortcut_changed],
                        ["brightness_down_shortcut", this.on_shortcut_changed],
                        ["toggle_on_off_shortcut", this.on_shortcut_changed],
                        ["way_to_set_off", null],
                        ["minimum_brightness", this.on_brightness_range_changed],
                        ["maximum_brightness", this.on_brightness_range_changed],
                        ["screen_temp", null],
                        ["last_resume_date", null],
                        ["gamma_or_temp", this._check_xsct],
                        ["minimum_gamma", this.on_gamma_range_changed],
                        ["maximum_gamma", this.on_gamma_range_changed],
                        ["minimum_temp", this.on_temp_range_changed],
                        ["maximum_temp", this.on_temp_range_changed],
                        ["options_type", this.on_options_type_changed],
                        ["preset_list", this.on_preset_list_changed],
                        ["preset_list_temp", this.on_preset_list_changed],
                        ["preset_selected_keybind", null],
                        ["baga_icon", this.on_gui_icon_changed],
                        ["resume_detect_method", null],
                        ["show_shortcuts_in_menu", null],
                        ["last_values_string_temp", null],
                        ["last_values_string", null],
                        ["monitor_names", this._onMonitorNamesChanged],
                        ["monitor_order", this._onMonitorOrderChanged],
                        ["last_output_brightness", null] ]) {
                this.settings.bind(property_name, property_name, callback, null);
                this.old_preset_list = this.preset_list;
                this.old_preset_list_temp = this.preset_list_temp;
        }
        this.sunrise_sunset();
    }

    on_preset_list_changed() {
        this._translate_preset_names();
        this._init_preset_shortcuts();
    }

    on_disable_nightmode_changed() {
        if (this.disable_nightmode) {
            let gsettings = Gio.Settings.new("org.cinnamon.settings-daemon.plugins.color");
            let nightmode_is_enabled = gsettings.get_boolean("night-light-enabled");
            if (nightmode_is_enabled)
                gsettings.set_boolean("night-light-enabled", false);
        }
    }

    on_brightness_range_changed() {
        let outside = this._clamp_brightness();
        if (this.menu_sliders == null)
            this._init_menu_sliders();
        this.menu_sliders.update_items_brightness();
        this.update_brightness_active(outside);
    }

    _clamp_brightness() {
        let clamp = (value) => this.get_range_value(this.minimum_brightness, this.maximum_brightness, value);
        let outside = this._brightness != clamp(this._brightness);
        this._brightness = clamp(this._brightness);
        for (let name in this.output_brightness) {
            let value = clamp(this.output_brightness[name]);
            if (value != this.output_brightness[name]) outside = true;
            this.output_brightness[name] = value;
        }
        return outside;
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

    update_brightness_active(outside) {
        let active = this.is_brightness_active();
        if(active) {
            this.update_xrandr_outside(outside);
        }
    }

    is_brightness_active() {
        return this.options_type == AppletConstants.OptionsType.ALL ||
               this.options_type == AppletConstants.OptionsType.BRIGHTNESS;
    }

    update_xrandr_outside(outside) {
        if(outside) {
            this.update_xrandr();
        }
    }

    on_temp_range_changed() {
        let value = this.get_range_value(this.minimum_temp, this.maximum_temp, this.screen_temp);
        if (this.screen_temp != value) {
            this.screen_temp = value;
        }
    }

    on_gamma_range_changed() {
        let outside = false;
        outside = this.on_gamma_red_range_changed() || outside;
        outside = this.on_gamma_green_range_changed() || outside;
        outside = this.on_gamma_blue_range_changed() || outside;
        this.update_gamma_active(outside);
    }

    on_gamma_red_range_changed() {
        let value = this.get_range_value(this.minimum_gamma, this.maximum_gamma, this.gamma_red);
        let outside = this.gamma_red != value;
        this.gamma_red = value;
        return outside;
    }

    on_gamma_green_range_changed() {
        let value = this.get_range_value(this.minimum_gamma, this.maximum_gamma, this.gamma_green);
        let outside = this.gamma_green != value;
        this.gamma_green = value;
        return outside;
    }

    on_gamma_blue_range_changed() {
        let value = this.get_range_value(this.minimum_gamma, this.maximum_gamma, this.gamma_blue);
        let outside = this.gamma_blue != value;
        this.gamma_blue = value;
        return outside;
    }

    update_gamma_active(outside) {
        let active = this.is_gamma_active();
        if(active) {
            this.update_xrandr_outside(outside);
        }
    }

    is_gamma_active() {
        return this.options_type == AppletConstants.OptionsType.ALL ||
               this.options_type == AppletConstants.OptionsType.GAMMA;
    }

    on_options_type_changed() {
        this._init_menu_sliders();
        this.set_MAX_TR_LENGTH();
        this.update_tooltip();
    }

    set_MAX_TR_LENGTH() {
        if (this.options_type == 2) {
            MAX_TR_LENGTH = TR_RED.length;
            for (let tr of [TR_GREEN, TR_BLUE, TR_SUNRISE, TR_SUNSET, TR_TEMPERATURE]) {
                if (tr.length > MAX_TR_LENGTH) MAX_TR_LENGTH = tr.length;
            }
        } else {
            MAX_TR_LENGTH = TR_BRIGHTNESS.length;
            for (let tr of [TR_RED, TR_GREEN, TR_BLUE, TR_SUNRISE, TR_SUNSET, TR_TEMPERATURE]) {
                if (tr.length > MAX_TR_LENGTH) MAX_TR_LENGTH = tr.length;
            }
        }
        MAX_TR_LENGTH += 4;
    }

    on_gui_icon_changed() {
        this.set_gui_icon();
    }

    set_gui_icon() {
        const state = this.is_running ? "on" : this.way_to_set_off === "nochange" ? "off" : "full";
        if (this.follow_system_theme) {
            this.set_applet_icon_symbolic_name("display-brightness-symbolic");
        } else if (this.baga_icon === "yaru") {
            this.set_applet_icon_symbolic_name("yaru-" + state);
        } else {
            this.set_applet_icon_name(this.baga_icon + "-" + state);
        }
        this._applet_icon.opacity = this.follow_system_theme && !this.is_running ? 120 : 255;
    }

    remove_file_schema(path) {
        path = path.replace(this.file_schema, "");
        return path;
    }

    replace_tilde_with_home_directory(path) {
        let home_directory = GLib.get_home_dir();
        path = path.replace(this.home_shortcut, home_directory);
        return path;
    }

    file_exists(path) {
        return GLib.file_test(path, GLib.FileTest.EXISTS);
    }

    _connect_signals() {
        try {
            this.actor.connect('scroll-event', (actor, event) => { this.on_mouse_scroll(actor, event) });
        }
        catch(e) {
            global.log("Error while connecting signals: " + e);
        }
        this._monitors_changed_id = Main.layoutManager.connect('monitors-changed', () => this._on_monitors_changed());
    }

    // Monitors plugged, unplugged or rearranged: list them again and restore their brightness.
    _on_monitors_changed() {
        if (this._monitors_changed_timeout) clearTimeout(this._monitors_changed_timeout);
        this._monitors_changed_timeout = setTimeout(() => {
            this._monitors_changed_timeout = 0;
            if (this.apply_changing_monitors) {
                Extension.reloadExtension(uuid, Extension.Type.APPLET);
                return;
            }
            this._list_screen_outputs(() => {
                this.set_connected_screen();
                this._init_menu_sliders();
                if (this.is_running) {
                    if (this.useScreenTemp)
                        this.update_xsct();
                    else
                        this.update_xrandr();
                }
                this.update_tooltip();
            });
        }, 1000);
    }

    on_mouse_scroll(actor, event) {
        if(this.update_scroll) {
            let direction = event.get_scroll_direction();
            if (direction === Clutter.ScrollDirection.UP) {
                this.increase_brightness_scroll();
            }
            else if (direction === Clutter.ScrollDirection.DOWN) {
                this.decrease_brightness_scroll();
            }
        }
    }

    update_brightness_scroll(value) {
        let _value = this.get_range_value(this.minimum_brightness, this.maximum_brightness, value);
        if(_value != this.brightness) {
            this.update_brightness(_value);
            if (this.menu_sliders == null)
                this._init_menu_sliders();
            this.menu_sliders.update_items_brightness();
        }
    }

    increase_brightness_scroll() {
        this.change_brightness_scroll(this.scroll_step);
    }

    decrease_brightness_scroll() {
        this.change_brightness_scroll(-this.scroll_step);
    }

    // Changes all monitors by the same step, keeping the differences between them.
    change_brightness_scroll(step) {
        if (this.useScreenTemp) {
            this.update_brightness_scroll(this.brightness + step);
            return;
        }
        for (let output of this.get_connected_outputs()) {
            let name = output.output_name;
            this.output_brightness[name] = this.get_range_value(this.minimum_brightness, this.maximum_brightness,
                                                                this.get_output_brightness(name) + step);
        }
        if (this.menu_sliders == null)
            this._init_menu_sliders();
        this.menu_sliders.update_items_brightness();
        this.update_xrandr();
        this.update_tooltip();
    }

    // Brightness common to all monitors; their average if they differ.
    get brightness() {
        let outputs = this.useScreenTemp ? [] : this.get_connected_outputs();
        if (outputs.length === 0) return this._brightness;
        let sum = 0;
        for (let output of outputs) sum += this.get_output_brightness(output.output_name);
        return Math.round(sum / outputs.length);
    }

    // Sets the same brightness on all monitors.
    set brightness(value) {
        this._brightness = value;
        this.output_brightness = {};
    }

    get_output_brightness(output_name) {
        let value = this.output_brightness[output_name];
        return value === undefined ? this._brightness : value;
    }

    update_output_brightness(output_name, value) {
        this.output_brightness[output_name] = value;
        this.update_xrandr();
        this.update_tooltip();
    }

    // Presets apply to all monitors: start from a common brightness.
    _equalize_brightness() {
        this.brightness = this.brightness;
        this._needed_updates();
    }

    toggle_on_off_applet() {
        if (this.is_running) {
            switch (this.way_to_set_off) {
                case "nochange":
                    this.is_running = false;
                    this.set_gui_icon();
                    if (this.useScreenTemp)
                        this.update_xsct();
                    else
                        this.update_xrandr();
                    break;
                case "all100":
                    this.is_running = false;
                    this.set_gui_icon();
                    this.brightness = 100;
                    if (this.useScreenTemp) {
                        this.screen_temp = 6500;
                        this.update_xsct();
                    } else {
                        this.gamma_red = 100;
                        this.gamma_green = 100;
                        this.gamma_blue = 100;
                        this.update_xrandr();
                    }
                    this.save_last_values();
            }
        } else {
            this.is_running = true;
            this.set_gui_icon();
            this.on_applet_added_to_panel();
        }
        this.update_tooltip()
    }

    /** Keybinding
   */
    on_shortcut_changed() {
        try{
            Main.keybindingManager.removeHotKey("brightnessUp");
            Main.keybindingManager.removeHotKey("brightnessDn");
            Main.keybindingManager.removeHotKey("toggleDnOff");
        } catch(e) {}
        if (this.brightness_up_shortcut != null) {
            Main.keybindingManager.addHotKey("brightnessUp", this.brightness_up_shortcut, (event) => this.increase_brightness_scroll())
        }
        if (this.brightness_down_shortcut != null) {
            Main.keybindingManager.addHotKey("brightnessDn", this.brightness_down_shortcut, (event) => this.decrease_brightness_scroll())
        }
        if (this.toggle_on_off_shortcut != null) {
            Main.keybindingManager.addHotKey("toggleDnOff", this.toggle_on_off_shortcut, (event) => this.toggle_on_off_applet())
        }
    }


    // Override
    on_applet_clicked(event) {
        if (this.menu_sliders == null || this.menu_sliders.useScreenTemp != this.useScreenTemp)
            this._init_menu_sliders();
        this.menu_sliders.refresh();
        this.menu_sliders.toggle();
    }

    on_applet_middle_clicked(event) {
        this.toggle_on_off_applet()
    }

    _check_fullscreen_mode() {
        if (!this.all100OnFullscreen) return;
        let fullscreen = this.is_fullscreen();
        if (fullscreen === this.isInFullscreenMode) return;
        if (fullscreen === true) {
            this.brightness = 100;
            if (this.useScreenTemp) {
                this.screen_temp = 6500;
                this.update_xsct();
            } else {
                this.gamma_red = 100;
                this.gamma_green = 100;
                this.gamma_blue = 100;
                this.update_xrandr();
            }
            this.isInFullscreenMode = true;
            this.save_last_values();
        } else {
            this.is_running = true;
            this.isInFullscreenMode = false;
            this.on_applet_added_to_panel();
        }
    }

    // Override
    on_applet_added_to_panel() {
        this._last_period = "";
        if (this.last_resume_date == undefined)
            this.last_resume_date = "";
        this._translate_preset_names();
        this.on_shortcut_changed();
        this.on_disable_nightmode_changed();
        this.set_MAX_TR_LENGTH();
        this._check_sunrise_sunset(true);
        this.update_tooltip();
    }

    // Override
    on_applet_removed_from_panel() {
        this._removed = true;
        // Nothing to save when removed before being initialized.
        if (this.menu_sliders != null) {
            this.save_last_values();
            this.menu_sliders.destroy();
            this.menu_sliders = null;
        }
        if (this._monitors_changed_id) {
            Main.layoutManager.disconnect(this._monitors_changed_id);
            this._monitors_changed_id = 0;
        }
        try{
            Main.keybindingManager.removeHotKey("brightnessUp");
            Main.keybindingManager.removeHotKey("brightnessDn");
            Main.keybindingManager.removeHotKey("toggleDnOff");
            while (this.bagaShortcuts.length > 0) {
                Main.keybindingManager.removeHotKey(this.bagaShortcuts.pop());
            }
        } catch(e) {}
        this.is_running = false;
        remove_all_sources();
        this.settings.finalize();
    }

    _init_gui() {
        this.set_gui_icon();
    }

    // Runs xrandr in the background, so that Cinnamon never waits for it, then calls callback.
    _list_screen_outputs(callback) {
        Util.spawnCommandLineAsyncIO("", (stdout, stderr, exitCode) => {
            if (this._removed) return;
            if (exitCode === 0)
                this.screen_outputs = parseScreenOutputs(stdout);
            else
                global.logError(`${uuid}: unable to list monitors: ${stderr}`);
            callback();
        }, { argv: [this.xrandr_name, "--current", "--props"] });
    }

    set_connected_screen() {
        this.output_indexes = [];
        for(let screen_name in this.screen_outputs) {
            let outputs = this.screen_outputs[screen_name];
            if(this.set_connected_outputs(outputs)) {
                this.screen_name = screen_name;
                this._publishMonitors();
                return true;
            }
        }
        this._publishMonitors();
        return false;
    }

    // Keep the settings editor in desktop order without dropping names for unplugged outputs.
    _publishMonitors() {
        const monitors = this.get_connected_outputs().map(output => ({
            connector: output.output_name,
            label: this._defaultOutputLabel(output)
        }));
        if (JSON.stringify(monitors) !== JSON.stringify(this.settings.getValue("detected_monitors"))) {
            this.settings.setValue("detected_monitors", monitors);
        }
    }

    _onMonitorNamesChanged() {
        if (this._removed || !this.menu_sliders || this.useScreenTemp) return;
        this.menu_sliders.updateLabels();
        this.update_tooltip();
    }

    _onMonitorOrderChanged() {
        if (this._removed || !this.menu_sliders || this.useScreenTemp) return;
        this.menu_sliders.reorder(this.getMenuOutputs());
        this.update_tooltip();
    }

    set_connected_outputs(outputs) {
        let found = false;
        for(let i = 0; i < outputs.length; ++i) {
            let output = outputs[i];
            if(output.is_connected) {
                this.output_indexes.push(i);
                found = true;
            }
        }
        return found;
    }

    // Connected monitors, from left to right.
    get_connected_outputs() {
        let outputs = this.screen_outputs ? this.screen_outputs[this.screen_name] : null;
        if (!outputs) return [];
        return this.output_indexes.map((index) => outputs[index])
                                  .filter((output) => output != undefined)
                                  .sort((a, b) => a.x - b.x);
    }

    // Only presentation changes. Keep the original output order for xrandr.
    getMenuOutputs() {
        const outputs = this.get_connected_outputs();
        if (!Array.isArray(this.monitor_order) || !this.monitor_order.length) return outputs;
        const rank = output => {
            const index = this.monitor_order.indexOf(output.output_name);
            return index < 0 ? this.monitor_order.length : index;
        };
        return outputs.slice().sort((a, b) => rank(a) - rank(b));
    }

    get_output_label(output) {
        const name = this.monitor_names && this.monitor_names[output.output_name];
        if (typeof name === "string" && name.trim()) return name.trim();
        return this._defaultOutputLabel(output);
    }

    _defaultOutputLabel(output) {
        if (!output.model)
            return /^(eDP|LVDS)/i.test(output.output_name) ? _("Built-in display") : output.output_name;
        let same_model = this.get_connected_outputs().filter((other) => other.model === output.model);
        return same_model.length > 1 ? `${output.model} (${output.output_name})` : output.model;
    }

    _init_values() {
        this.load_last_values();
    }

    load_last_values() {
        try {
            if (this.useScreenTemp) {
                if(this.last_values_string_temp.length > 0) {
                    let row = TempValues.to_last_values_row_temp(this.last_values_string_temp);
                    this.screen_name = row.screen_name;
                    let output_indexes = row.output_indexes_string.split(this.output_indexes_separator);
                    this.output_indexes = output_indexes.map(function(output_index) { return parseInt(output_index); });
                    this.brightness = row.brightness;
                    this.screen_temp = row.temperature;
                }
            } else {
                if(this.last_values_string.length > 0) {
                    let row = Values.to_last_values_row(this.last_values_string);
                    this.screen_name = row.screen_name;
                    let output_indexes = row.output_indexes_string.split(this.output_indexes_separator);
                    this.output_indexes = output_indexes.map(function(output_index) { return parseInt(output_index); });
                    this.brightness = row.brightness;
                    this.gamma_red = row.gamma_red;
                    this.gamma_green = row.gamma_green;
                    this.gamma_blue = row.gamma_blue;
                }
                if (this.last_output_brightness) {
                    let saved = JSON.parse(this.last_output_brightness);
                    for (let name in saved) {
                        if (Number.isFinite(saved[name])) this.output_brightness[name] = saved[name];
                    }
                    this._clamp_brightness();
                }
            }
        }
        catch(e) {
            global.log("Error while loading last values: " + e);
        }
    }

    _up_to_preset(preset) {
        if (!this.is_running) return;
        this._equalize_brightness();
        let _interval;
        if (this.useScreenTemp) {
            this.target_brightness = Math.max(preset["brightness"], this.minimum_brightness);
            this.target_temperature = Math.max(preset["temperature"], this.minimum_temp);
            _interval = setInterval( () => {
                if (this.target_brightness === this.brightness &&
                    this.target_temperature ===  this.screen_temp
                ) {
                    clearInterval(_interval);
                    return
                }

                this.brightness = (this.smooth_duration == 0) ? this.target_brightness : this.brightness + Math.sign(this.target_brightness - this.brightness);

                if (this.smooth_duration === 0) {
                    this.screen_temp = this.target_temperature;
                } else {
                    let diff_temp = this.target_temperature - this.screen_temp;
                    if (Math.abs(diff_temp) < 10)
                        this.screen_temp += Math.sign(diff_temp);
                    else if (Math.abs(diff_temp) < 100)
                        this.screen_temp += 10 * Math.sign(diff_temp);
                    else if (Math.abs(diff_temp) < 1000)
                        this.screen_temp += 100 * Math.sign(diff_temp);
                    else
                        this.screen_temp += 1000 * Math.sign(diff_temp);
                }
                this._needed_updates();
            }, this.smooth_duration);
        } else {
            this.target_brightness = Math.max(preset["brightness"], this.minimum_brightness);
            this.target_gamma_red = Math.max(preset["gamma_red"], this.minimum_gamma);
            this.target_gamma_green = Math.max(preset["gamma_green"], this.minimum_gamma);
            this.target_gamma_blue = Math.max(preset["gamma_blue"], this.minimum_gamma);
            _interval = setInterval( () => {
                if (this.target_brightness === this.brightness &&
                    this.target_gamma_red ===  this.gamma_red &&
                    this.target_gamma_green === this.gamma_green &&
                    this.target_gamma_blue === this.gamma_blue
                ) {
                    clearInterval(_interval);
                    return
                }

                this.brightness = (this.smooth_duration == 0) ? this.target_brightness : this.brightness + Math.sign(this.target_brightness - this.brightness);
                this.gamma_red = (this.smooth_duration == 0) ? this.target_gamma_red : this.gamma_red + Math.sign(this.target_gamma_red - this.gamma_red);
                this.gamma_green = (this.smooth_duration == 0) ? this.target_gamma_green : this.gamma_green + Math.sign(this.target_gamma_green - this.gamma_green);
                this.gamma_blue = (this.smooth_duration == 0) ? this.target_gamma_blue : this.gamma_blue + Math.sign(this.target_gamma_blue - this.gamma_blue);
                this._needed_updates();
            }, this.smooth_duration);
        }
    }

    _translate_preset_names() {
        var new_preset_list = this.preset_list;
        for (let i=0; i < new_preset_list.length; i++) {
            let preset = new_preset_list[i];
            let name = preset["name"];
            if (name.length > 0 && name != _(name)) {
                new_preset_list[i]["name"] = _(name);
            }
        }
        this.preset_list = new_preset_list;
        new_preset_list = this.preset_list_temp;
        for (let i=0; i < new_preset_list.length; i++) {
            let preset = new_preset_list[i];
            let name = preset["name"];
            if (name.length > 0 && name != _(name)) {
                new_preset_list[i]["name"] = _(name);
            }
        }
        this.preset_list_temp = new_preset_list;
    }

    _init_preset_shortcuts() {
        while (this.bagaShortcuts.length > 0) {
            Main.keybindingManager.removeHotKey(this.bagaShortcuts.pop());
        }
        let presets = this.useScreenTemp ? this.preset_list_temp : this.preset_list;
        presets.forEach((preset, index) => {
            if (!preset.show || preset["shortcut"] == null || preset["shortcut"].length <= 2) return;
            let nameShortcut = "baga-" + this.instance_id + "-" + index;
            Main.keybindingManager.addHotKey(nameShortcut, preset["shortcut"], () => this._up_to_preset(preset));
            this.bagaShortcuts.push(nameShortcut);
        });
    }

    _init_menu_sliders() {
        if (this.menu_sliders != null) this.menu_sliders.destroy();
        this.menu_sliders = this.useScreenTemp ?
            new AppletGui.MenuSliders(this, this.panel_orientation) :
            new AppletGui.MonitorSliders(this, this.panel_orientation);
    }

    update_tooltip() {
        if (!this.useScreenTemp) {
            let lines = this.getMenuOutputs().map((output) =>
                `${this.get_output_label(output)}: ${this.get_output_brightness(output.output_name)}%`);
            this.set_applet_tooltip(lines.length > 0 ? lines.join("\n") : TR_BRIGHTNESS);
            return;
        }
        let tips = [];
        if (this.options_type != AppletConstants.OptionsType.GAMMA) { // != 2
            let s_brightness = "" + this.brightness;
            if (this.brightness < 100) s_brightness = " " + s_brightness;
            if (this.brightness < 10 ) s_brightness = " " + s_brightness;
            if (this.useScreenTemp)
                tips.push(" ".repeat(MAX_TR_LENGTH - TR_BRIGHTNESS.length - 3) + `${TR_BRIGHTNESS}    <b>${s_brightness}</b>`);
            else
                tips.push(" ".repeat(MAX_TR_LENGTH - TR_BRIGHTNESS.length) + `${TR_BRIGHTNESS} <b>${s_brightness}</b>`);
        }
        if (this.options_type != AppletConstants.OptionsType.BRIGHTNESS) { // != 1
            if (this.useScreenTemp) {
                var s_temperature = "" + this.screen_temp + "   ";
                for (let v of [100000, 10000, 1000])
                    if (this.screen_temp < v) s_temperature = " " + s_temperature;
                tips.push(" ".repeat(MAX_TR_LENGTH - TR_TEMPERATURE.length) + `${TR_TEMPERATURE} <b>${s_temperature}</b>`);
            } else {
                let s_gamma_red = "" + this.gamma_red;
                if (this.gamma_red < 100) s_gamma_red = " " + s_gamma_red;
                if (this.gamma_red < 10 ) s_gamma_red = " " + s_gamma_red;
                tips.push(" ".repeat(MAX_TR_LENGTH - TR_RED.length) + `${TR_RED} <b>${s_gamma_red}</b>`);
                let s_gamma_green = "" + this.gamma_green;
                if (this.gamma_green < 100) s_gamma_green = " " + s_gamma_green;
                if (this.gamma_green < 10 ) s_gamma_green = " " + s_gamma_green;
                tips.push(" ".repeat(MAX_TR_LENGTH - TR_GREEN.length) + `${TR_GREEN} <b>${s_gamma_green}</b>`);
                let s_gamma_blue = "" + this.gamma_blue;
                if (this.gamma_blue < 100) s_gamma_blue = " " + s_gamma_blue;
                if (this.gamma_blue < 10 ) s_gamma_blue = " " + s_gamma_blue;
                tips.push(" ".repeat(MAX_TR_LENGTH - TR_BLUE.length) + `${TR_BLUE} <b>${s_gamma_blue}</b>`);
            }
        }
        tips.push("—".repeat(MAX_TR_LENGTH + 6));
        let str_sunrise = _("Sunrise") + " " + this.frac_to_h_m(this.sunrise);
        tips.push(" ".repeat(MAX_TR_LENGTH - TR_SUNRISE.length) + str_sunrise);
        let str_sunset = _("Sunset") + " " + this.frac_to_h_m(this.sunset);
        tips.push(" ".repeat(MAX_TR_LENGTH - TR_SUNSET.length) + str_sunset);

        if (this.useScreenTemp) {
            for (let preset of this.preset_list_temp) {
                if (this.brightness == preset["brightness"] &&
                    this.screen_temp == preset["temperature"]
                ) {
                    tips.unshift("—".repeat(MAX_TR_LENGTH + 6));
                    tips.unshift(preset["name"]);
                }
            }
        } else {
            for (let preset of this.preset_list) {
                if (this.brightness == preset["brightness"] &&
                    this.gamma_red == preset["gamma_red"] &&
                    this.gamma_green == preset["gamma_green"] &&
                    this.gamma_blue == preset["gamma_blue"]
                ) {
                    tips.unshift("—".repeat(MAX_TR_LENGTH + 6));
                    tips.unshift(preset["name"]);
                }
            }
        }
        this.set_applet_tooltip(tips.join("\n"), true);
    }

    update_temperature(value) {
        this.screen_temp = value;
        this.update_xsct();
        this.update_tooltip();
    }

    update_brightness(value) {
        this.brightness = value;
        if (this.useScreenTemp)
            this.update_xsct();
        else
            this.update_xrandr();
        this.update_tooltip();
    }

    _update_at_startup() {
        if (!this.is_running || !this.apply_startup) return;
        if (this.useScreenTemp)
            this.update_xsct();
        else
            this.update_xrandr();
    }

    // Only one xrandr process at a time: while a slider is dragged, intermediate values are
    // skipped and the last one is always applied last.
    update_xrandr() {
        if (this._xrandr_running) {
            this._xrandr_pending = true;
            return;
        }
        let argv = this.get_xrandr_argv();
        if (argv == null) return;
        this._xrandr_running = true;
        try {
            Util.spawnCommandLineAsyncIO("", (stdout, stderr, exitCode) => {
                this._xrandr_running = false;
                if (exitCode !== 0)
                    global.logError(`${uuid}: "${argv.join(" ")}" failed: ${stderr}`);
                if (!this._removed && this._xrandr_pending) {
                    this._xrandr_pending = false;
                    this.update_xrandr();
                }
            }, { argv: argv });
        } catch(e) {
            this._xrandr_running = false;
            global.logError(`${uuid}: unable to run xrandr: ${e}`);
        }
    }

    update_xsct() {
        let xsct_temp = this.screen_temp;
        let xsct_brightness = Math.min(this.brightness / 100, 1.0);
        Util.spawn_async([`${this.xsct_name}`, `${xsct_temp}`, `${xsct_brightness}`]);
    }

    get_xrandr_argv() {
        let outputs = this.get_connected_outputs();
        if (outputs.length === 0) return null;
        let gamma_parameter = this._get_gamma_parameter();
        let argv = [this.xrandr_name, "--current", "--screen", this._get_screen_parameter()];
        for (let output of outputs) {
            argv.push("--output", output.output_name,
                      "--brightness", this._get_scaled_parameter(this.get_output_brightness(output.output_name)),
                      "--gamma", gamma_parameter);
        }
        return argv;
    }

    _get_screen_parameter() {
        let matches = this.number_regex.test(this.screen_name) ? this.screen_name.match(this.number_regex) : ["0"];
        let screen_index = matches.length > 0 ? ""+matches[0] : "0";
        return screen_index;
    }

    _get_scaled_parameter(number) {
        number = number / 100;
        let parameter = number.toString();
        return parameter;
    }

    _get_number_of_monitors() {
        let nMonitors = Main.layoutManager.monitors.length;
        return nMonitors;
    }

    _get_gamma_parameter() {
        let parameter_red = this._get_scaled_parameter(this.gamma_red);
        let parameter_green = this._get_scaled_parameter(this.gamma_green);
        let parameter_blue = this._get_scaled_parameter(this.gamma_blue);
        let parameter = parameter_red + this.gamma_separator + parameter_green + this.gamma_separator + parameter_blue;
        return parameter;
    }

    is_fullscreen() {
        return global.display.get_monitor_in_fullscreen(this.panel.monitorIndex);
    }

    // Start one set of sources per instance. Toggling pauses their work without
    // creating duplicates or losing the save timer while the applet is off.
    _scheduleTimers() {
        this._periodicTimers.forEach(id => clearTimeout(id));
        this._periodicTimers = [];
        if (this._removed || !this.menu_sliders) return;

        const every = (seconds, callback) => {
            if (!(seconds > 0)) return;
            this._periodicTimers.push(timeout_add_seconds(seconds, () => {
                if (this.is_running) callback.call(this);
                return !this._removed;
            }));
        };
        every(5, this._check_fullscreen_mode);
        every(30, this.detect_resume);
        every(60, this._check_sunrise_sunset);
        every(this.save_every, this.save_last_values);
        every(this.apply_every, this._needed_updates);
    }

    save_last_values() {
        try {
            let output_indexes_string = this.output_indexes.join(this.output_indexes_separator);
            let row;
            if (this.useScreenTemp) {
                row = new TempValues.TempLastValuesRow(this.screen_name, output_indexes_string, this.brightness, this.screen_temp);
                this.last_values_string_temp = TempValues.to_csv_string_temp(row);
            } else {
                row = new Values.LastValuesRow(this.screen_name, output_indexes_string, this._brightness,
                                                   this.gamma_red, this.gamma_green, this.gamma_blue);
                this.last_values_string = Values.to_csv_string(row);
                this.last_output_brightness = JSON.stringify(this.output_brightness);
            }
        }
        catch(e) {
            global.log("Error while saving last values: " + e);
        }
    }

    _check_sunrise_sunset(starting=false) {
        let d = new Date();
        let fraction = d.getHours() + d.getMinutes() / 60;
        let period = (fraction >= this.sunrise && fraction < this.sunset) ? "day" : "night";
        if (starting === true || period !== this._last_period || this._last_period.length === 0) {
            if (period === "day")
                this._use_first_sunrise_preset();
            else
                this._use_first_sunset_preset();
        }
    }

    _use_first_sunrise_preset() {
        if (!this.is_running) return;
        if (this.useScreenTemp) {
            for (let preset of this.preset_list_temp) {
                if (preset.show && preset.start_at_sunrise) {
                    this._equalize_brightness();
                    this.target_brightness = preset.brightness;
                    this.target_temperature = preset.temperature;

                    let _interval = setInterval( () => {
                        if (this.target_brightness === this.brightness &&
                            this.target_temperature ===  this.screen_temp
                        ) {
                            clearInterval(_interval);
                            return
                        }

                        this.brightness = (this.smooth_duration == 0) ? this.target_brightness : this.brightness + Math.sign(this.target_brightness - this.brightness);

                        if (this.smooth_duration === 0) {
                            this.screen_temp = this.target_temperature;
                        } else {
                            let diff_temp = this.target_temperature - this.screen_temp;
                            if (Math.abs(diff_temp) < 10)
                                this.screen_temp += Math.sign(diff_temp);
                            else if (Math.abs(diff_temp) < 100)
                                this.screen_temp += 10 * Math.sign(diff_temp);
                            else if (Math.abs(diff_temp) < 1000)
                                this.screen_temp += 100 * Math.sign(diff_temp);
                            else
                                this.screen_temp += 1000 * Math.sign(diff_temp);
                        }

                        this._needed_updates();
                    }, this.smooth_duration);
                    break;
                }
            }
        } else {
            for (let preset of this.preset_list) {
                if (preset.show && preset.start_at_sunrise) {
                    this._equalize_brightness();
                    this.target_brightness = preset.brightness;
                    this.target_gamma_blue = preset.gamma_blue;
                    this.target_gamma_green = preset.gamma_green;
                    this.target_gamma_red = preset.gamma_red;

                    let _interval = setInterval( () => {
                        if (this.target_brightness === this.brightness &&
                            this.target_gamma_red ===  this.gamma_red &&
                            this.target_gamma_green === this.gamma_green &&
                            this.target_gamma_blue === this.gamma_blue
                        ) {
                            clearInterval(_interval);
                            return
                        }

                        this.brightness = (this.smooth_duration == 0) ? this.target_brightness : this.brightness + Math.sign(this.target_brightness - this.brightness);
                        this.gamma_red = (this.smooth_duration == 0) ? this.target_gamma_red : this.gamma_red + Math.sign(this.target_gamma_red - this.gamma_red);
                        this.gamma_green = (this.smooth_duration == 0) ? this.target_gamma_green : this.gamma_green + Math.sign(this.target_gamma_green - this.gamma_green);
                        this.gamma_blue = (this.smooth_duration == 0) ? this.target_gamma_blue : this.gamma_blue + Math.sign(this.target_gamma_blue - this.gamma_blue);

                        this._needed_updates();
                    }, this.smooth_duration);
                    break;
                }
            }
        }
        this._last_period = "day";
    }

    _use_first_sunset_preset() {
        if (!this.is_running) return;
        if (this.useScreenTemp) {
            for (let preset of this.preset_list_temp) {
                if (preset.show && preset.start_at_sunset) {
                    this._equalize_brightness();
                    this.target_brightness = preset.brightness;
                    this.target_temperature = preset.temperature;

                    let _interval = setInterval( () => {
                        if (this.target_brightness === this.brightness &&
                            this.target_temperature ===  this.screen_temp
                        ) {
                            clearInterval(_interval);
                            return
                        }

                        this.brightness = (this.smooth_duration == 0) ? this.target_brightness : this.brightness + Math.sign(this.target_brightness - this.brightness);

                        if (this.smooth_duration === 0) {
                            this.screen_temp = this.target_temperature;
                        } else {
                            let diff_temp = this.target_temperature - this.screen_temp;
                            if (Math.abs(diff_temp) < 10)
                                this.screen_temp += Math.sign(diff_temp);
                            else if (Math.abs(diff_temp) < 100)
                                this.screen_temp += 10 * Math.sign(diff_temp);
                            else if (Math.abs(diff_temp) < 1000)
                                this.screen_temp += 100 * Math.sign(diff_temp);
                            else
                                this.screen_temp += 1000 * Math.sign(diff_temp);
                        }

                        this._needed_updates();
                    }, this.smooth_duration);
                    break;
                }
            }
        } else {
            for (let preset of this.preset_list) {
                if (preset.show && preset.start_at_sunset) {
                    this._equalize_brightness();
                    this.target_brightness = preset.brightness;
                    this.target_gamma_blue = preset.gamma_blue;
                    this.target_gamma_green = preset.gamma_green;
                    this.target_gamma_red = preset.gamma_red;

                    let _interval = setInterval( () => {
                        if (this.target_brightness === this.brightness &&
                            this.target_gamma_red ===  this.gamma_red &&
                            this.target_gamma_green === this.gamma_green &&
                            this.target_gamma_blue === this.gamma_blue
                        ) {
                            clearInterval(_interval);
                            return
                        }

                        this.brightness = (this.smooth_duration == 0) ? this.target_brightness : this.brightness + Math.sign(this.target_brightness - this.brightness);
                        this.gamma_red = (this.smooth_duration == 0) ? this.target_gamma_red : this.gamma_red + Math.sign(this.target_gamma_red - this.gamma_red);
                        this.gamma_green = (this.smooth_duration == 0) ? this.target_gamma_green : this.gamma_green + Math.sign(this.target_gamma_green - this.gamma_green);
                        this.gamma_blue = (this.smooth_duration == 0) ? this.target_gamma_blue : this.gamma_blue + Math.sign(this.target_gamma_blue - this.gamma_blue);

                        this._needed_updates();
                    }, this.smooth_duration);
                    break;
                }
            }
        }
        this._last_period = "night";
    }

    _needed_updates() {
        if (this.menu_sliders == null) return;
        this.menu_sliders.update_items_brightness();
        if (this.useScreenTemp) {
            this.menu_sliders.update_items_temperature();
            this.update_xsct();
        } else {
            this.update_xrandr();
        }
        this.update_tooltip();
        if (this.useScreenTemp) this.menu_sliders.update_preset_ornaments();
    }

    on_preset_copy_shortcut() {
        this._clipboard.set_text(St.ClipboardType.CLIPBOARD, this.preset_selected_keybind);
    }

    on_preset_sunrise_sunset_button_clicked() {
        Util.spawnCommandLineAsync("cinnamon-settings nightlight");
    }

    on_preset_reload_button_clicked() {
        let to = setTimeout(() => {
            clearTimeout(to);
            Extension.reloadExtension(uuid, Extension.Type.APPLET);
        }, 1000);
    }

    on_values_reload_button_clicked() {
        let to = setTimeout(() => {
            clearTimeout(to);
            this.toggle_on_off_applet();
            this.toggle_on_off_applet();
            Extension.reloadExtension(uuid, Extension.Type.APPLET);
        }, 1000);
    }

    get useScreenTemp() {
        return this.gamma_or_temp == "temp";
    }
};








function main(metadata, orientation, panel_height, instance_id) {
    return new BrightnessAndGamma(metadata, orientation, panel_height, instance_id);
}
