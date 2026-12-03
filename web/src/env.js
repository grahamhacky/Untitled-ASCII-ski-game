// Sky and weather choices. A course has its own light; the settings can swap
// in any of these skies and force clear weather or snow. The result is a copy
// of the course definition with the light, haze and snowfall replaced, so the
// rest of the game never needs to know where they came from.

export const SKIES = [
  { id: 'course', name: 'Course default' },
  { id: 'dawn', name: 'Dawn', time: 'First light', elev: 4, turbidity: 3.2, rayleigh: 2.6, fog: 1.0, clouds: 0.38, exposure: 0.32 },
  { id: 'morning', name: 'Crisp morning', time: 'Early morning', elev: 14, turbidity: 2.8, rayleigh: 1.5, fog: 1.0, clouds: 0.22 },
  { id: 'bluebird', name: 'Bluebird', time: 'Bluebird day', elev: 44, turbidity: 1.6, rayleigh: 0.65, fog: 0.7, clouds: 0.06 },
  { id: 'afternoon', name: 'Afternoon', time: 'Afternoon', elev: 27, turbidity: 2.5, rayleigh: 1.0, fog: 0.9, clouds: 0.42 },
  { id: 'golden', name: 'Golden hour', time: 'Golden hour', elev: 7.5, turbidity: 5.5, rayleigh: 2.2, fog: 1.2, clouds: 0.3 },
  { id: 'sunset', name: 'Sunset', time: 'Sunset', elev: 2.6, turbidity: 4.2, rayleigh: 3.0, fog: 0.9, clouds: 0.45, exposure: 0.36 },
  { id: 'overcast', name: 'Overcast', time: 'Flat light', elev: 34, turbidity: 9, rayleigh: 1.2, fog: 1.8, clouds: 0.97, overcast: 1 },
  { id: 'night', name: 'Night session', time: 'Night, floodlit', elev: 32, turbidity: 2, rayleigh: 1, fog: 1.0, clouds: 0.18, night: 1, exposure: 0.42 },
];

export const WEATHER = [
  { id: 'course', name: 'Course default' },
  { id: 'clear', name: 'Clear', snowfall: 0 },
  { id: 'light', name: 'Light snow', snowfall: 1 },
  { id: 'heavy', name: 'Heavy snow', snowfall: 2.4 },
];

export function skyName(id) {
  return (SKIES.find((s) => s.id === id) || SKIES[0]).name;
}

// course def + settings -> the def the world is built from
export function resolveEnv(def, settings = {}) {
  const sky = SKIES.find((s) => s.id === settings.sky) || SKIES[0];
  const wx = WEATHER.find((w) => w.id === settings.weather) || WEATHER[0];
  const out = { ...def, sun: { ...def.sun } };
  out.clouds = def.snowfall ? 0.7 : def.clouds ?? 0.3;
  out.exposure = def.exposure ?? 0.25;
  out.night = def.night || 0;
  out.overcast = def.overcast || 0;
  if (sky.id !== 'course') {
    out.sun.elev = sky.elev;
    out.turbidity = sky.turbidity;
    out.rayleigh = sky.rayleigh;
    out.fog = 0.0005 * sky.fog;
    out.clouds = sky.clouds;
    out.exposure = sky.exposure ?? 0.25;
    out.night = sky.night || 0;
    out.overcast = sky.overcast || 0;
    out.time = sky.time;
  }
  if (wx.id !== 'course') {
    const was = out.snowfall || 0;
    out.snowfall = wx.snowfall;
    if (wx.snowfall > 0) {
      // snow comes out of thick cloud and thickens the haze
      out.clouds = Math.max(out.clouds, wx.snowfall > 1.5 ? 0.95 : 0.72);
      out.fog = Math.max(out.fog, 0.0011 + wx.snowfall * 0.0005);
      if (wx.snowfall > 1.5) out.overcast = Math.max(out.overcast, 0.7);
      if (!was) out.time = (out.time || '') + (wx.snowfall > 1.5 ? ', heavy snow' : ', snowing');
    } else if (was) {
      out.fog = Math.min(out.fog, 0.0007);
      out.clouds = Math.min(out.clouds, 0.35);
      out.time = (out.time || '').replace(/,? ?(light )?snow(fall|ing)?/i, '');
    }
  }
  return out;
}
