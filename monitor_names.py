"""Monitor naming and ordering controls for Cinnamon's applet settings window."""

from gi.repository import Gtk
from xapp.SettingsWidgets import SettingsWidget


class MonitorNames(SettingsWidget):
    def __init__(self, info, key, settings):
        super().__init__()
        self.settings = settings
        self.entries = {}
        self.content_widget = Gtk.Grid(column_spacing=16, row_spacing=8)
        self.pack_start(self.content_widget, True, True, 0)
        self._rebuild()
        settings.listen("detected_monitors", self._rebuild)
        settings.listen("monitor_order", self._rebuild)
        settings.listen("monitor_names", self._refresh)

    def _rebuild(self, *_args):
        monitors = self.settings.get_value("detected_monitors")
        saved = self.settings.get_value("monitor_order")
        labels = {m["connector"]: m["label"] for m in monitors}
        # Keep disconnected ports in the saved sequence for the next reconnect.
        self.order = list(dict.fromkeys([*saved, *labels]))
        self.active = [port for port in self.order if port in labels]
        for child in self.content_widget.get_children():
            child.destroy()
        self.entries.clear()
        if not monitors:
            self.content_widget.attach(Gtk.Label(label="No active displays"), 0, 0, 2, 1)
        for index, connector in enumerate(self.active):
            label = Gtk.Label(label=connector, xalign=0)
            entry = Gtk.Entry(hexpand=True, max_length=40, placeholder_text=labels[connector])
            label.set_mnemonic_widget(entry)
            self.content_widget.attach(label, 0, index, 1, 1)
            self.content_widget.attach(entry, 1, index, 1, 1)
            self.entries[connector] = entry
            entry.connect("changed", self._save, connector)
            for column, step, icon in [(2, -1, "go-up-symbolic"), (3, 1, "go-down-symbolic")]:
                button = Gtk.Button.new_from_icon_name(icon, Gtk.IconSize.BUTTON)
                button.set_tooltip_text("Move up" if step < 0 else "Move down")
                button.set_sensitive(0 <= index + step < len(self.active))
                button.connect("clicked", self._move, index, step)
                self.content_widget.attach(button, column, index, 1, 1)
        if monitors:
            reset = Gtk.Button(label="Use desktop order", sensitive=bool(saved))
            reset.connect("clicked", lambda button: self.settings.set_value("monitor_order", []))
            self.content_widget.attach(reset, 1, len(monitors), 3, 1)
        self._refresh("monitor_names", self.settings.get_value("monitor_names"))
        self.content_widget.show_all()

    def _move(self, button, index, step):
        order = self.order.copy()
        first = order.index(self.active[index])
        second = order.index(self.active[index + step])
        order[first], order[second] = order[second], order[first]
        self.settings.set_value("monitor_order", order)

    def _refresh(self, key, names):
        for connector, entry in self.entries.items():
            name = names.get(connector, "")
            if entry.get_text() != name:
                entry.set_text(name)

    def _save(self, entry, connector):
        names = dict(self.settings.get_value("monitor_names"))
        text = entry.get_text()
        if text:
            names[connector] = text
        else:
            names.pop(connector, None)
        self.settings.set_value("monitor_names", names)
