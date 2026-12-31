# Per-monitor brightness

Adjust each active display separately from the Cinnamon panel. By default, sliders follow the
desktop layout from left to right. Scrolling the panel icon changes all displays
by the same step when scrolling is enabled.

![Separate brightness sliders for a built-in display at 76% and a Studio Display at 44%](docs/demo.png)

*Two simulated displays with independent brightness levels.*

## Rename and reorder monitors

Right-click the panel icon and open **Configure → General → Monitor names**.
Type a name beside a connected display, for example **Desk** or **Projector**.
The slider and tooltip update automatically. Clear the field to restore the detected name.

Use the **↑** and **↓** buttons to move a display in the menu and tooltip. Select **Use desktop order** to return to the left-to-right layout. Changes take effect immediately and do not move your desktop displays.

Names stay with the connector when you rearrange displays or reconnect a monitor.
If you swap cables, the names stay with the ports. Renaming a monitor leaves its brightness unchanged.

## Appearance

The panel uses a symbolic brightness icon and the theme’s slider colors. Disable **Follow the Cinnamon theme** in the icon settings to choose a bundled icon.

## Install

Use Cinnamon on X11 with `xrandr`. This applet changes software brightness.
It does not change the hardware backlight. Optional temperature mode requires
`xsct` and applies one setting to every display.

Download and extract the [source archive](https://github.com/ravimahdan/per-monitor-brightness/archive/refs/heads/main.zip) or clone the repository. Open a terminal in the project directory and choose **one** installation method.

### Current user

```bash
bash install.sh --user
```

This copies the applet to `~/.local/share/cinnamon/applets/per-monitor-brightness@local`. No administrator privileges are needed.

### All users

```bash
sudo bash install.sh --system
```

This copies the applet to `/usr/share/cinnamon/applets/per-monitor-brightness@local`. Each user enables it separately and keeps their own settings.

### Enable and update

Open **System Settings → Applets → Manage**, select **Per-monitor brightness** and click **+**. If it is missing, sign out and back in.

To update, rerun the same command from the new version and sign out and back in. If you previously installed a symbolic link, move the link aside first. Avoid keeping both a user and a system copy.

## Controls

- Click the panel icon to open the sliders. Middle-click to toggle the applet.
- Right-click to configure limits, shortcuts and presets.
- Sunrise and sunset schedules use Cinnamon Night Light settings by default.
  Enter coordinates manually or click the lookup button to contact ipinfo.io
  using Python 3. The service sees your public IP address and estimates your location.

## Development

Run `node --test tests/` with Node.js 18 or newer. The tests use sample xrandr
output and do not change display settings.

## More for Cinnamon

- [Arc Deck](https://github.com/ravimahdan/arc-deck): a start menu that shows all your apps at once
- [Arclight](https://github.com/ravimahdan/arclight): a calm theme, dark or light, in six accent colours
- [System Dashboard](https://github.com/ravimahdan/system-dashboard): CPU, GPU, memory, network and drives on the desktop
- [TODO Plus](https://github.com/ravimahdan/todo-plus): a task list on the desktop, with reminders and undo

## Credits

Adapted from [Brightness and gamma](https://github.com/linuxmint/cinnamon-spices-applets/tree/master/brightness-and-gamma-applet%40cardsurf)
by cardsurf and claudiux. See [COPYING](COPYING) and the credits in the source files.
The earlier changelog records upstream releases.
