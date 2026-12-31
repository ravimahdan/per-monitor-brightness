// The four 18-byte descriptors in the EDID base block start at byte 54.
function monitorName(hex) {
    for (const offset of [54, 72, 90, 108]) {
        const descriptor = hex.slice(offset * 2, offset * 2 + 36);
        if (!/^000000fc00/i.test(descriptor) || descriptor.length !== 36) continue;
        let name = "";
        for (let i = 10; i < descriptor.length; i += 2) {
            const code = parseInt(descriptor.slice(i, i + 2), 16);
            if (code === 10) break;
            if (code >= 32 && code < 127) name += String.fromCharCode(code);
        }
        return name.trim();
    }
    return "";
}

// Preserve output indices for saved settings, including inactive connectors.
function parseScreenOutputs(text) {
    const screens = {};
    const lines = text.split("\n");
    let outputs;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const screen = /^(Screen \d+):/i.exec(line);
        if (screen) {
            outputs = [];
            screens[screen[1]] = outputs;
            continue;
        }
        if (!outputs) continue;

        const output = /^(\S+)\s+(connected|disconnected)\b/.exec(line);
        if (output) {
            const geometry = /\s\d+x\d+([+-]\d+)[+-]\d+\b/.exec(line);
            outputs.push({
                output_name: output[1],
                is_connected: output[2] === "connected" && geometry !== null,
                x: geometry ? Number(geometry[1]) : 0,
                model: ""
            });
        } else if (outputs.length && /^\s+EDID:/.test(line)) {
            let hex = "";
            while (i + 1 < lines.length && /^\s+[\da-f]{32}\s*$/i.test(lines[i + 1])) {
                hex += lines[++i].trim();
            }
            outputs[outputs.length - 1].model = monitorName(hex);
        }
    }
    return screens;
}

if (typeof module !== "undefined") module.exports = { parseScreenOutputs };
