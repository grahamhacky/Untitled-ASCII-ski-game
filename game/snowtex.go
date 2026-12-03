package game

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"io"
	"math"
)

// The snow surface is a function of world position only. That is the whole
// point: a screen-space pattern slides over the slope as the camera moves and
// reads as noise, while a pattern pinned to the mountain reads as snow you are
// travelling over.
//
// The grain itself comes from a tile baked offline by tools/gen_snowtile.py and
// sampled at three world scales, each faded out by the pixel footprint (metres
// per pixel) before it can alias. A tile is far more convincing than summed
// sines for the same cost: it carries broken ridges, drift fronts and granular
// crust instead of a smooth wobble.

var sinTab [2048]float32
var sinScale float32

// snowTile holds the baked surface as 0..1 heights.
var snowTile [snowTileN * snowTileN]float32

func init() {
	sinScale = 2048 / (2 * math.Pi)
	for i := range sinTab {
		sinTab[i] = float32(math.Sin(float64(i) / 2048 * 2 * math.Pi))
	}
	zr, err := zlib.NewReader(bytes.NewReader(mustB64(snowTileZ)))
	if err != nil {
		panic("snow tile: " + err.Error())
	}
	raw, err := io.ReadAll(zr)
	if err != nil {
		panic("snow tile: " + err.Error())
	}
	if len(raw) != snowTileN*snowTileN {
		panic("snow tile: wrong size")
	}
	for i, b := range raw {
		snowTile[i] = float32(b) / 255
	}
}

func mustB64(s string) []byte {
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		panic("snow tile: " + err.Error())
	}
	return b
}

// wsin is a table sine, fast enough to run several times per snow pixel.
// Negative arguments wrap correctly: Go's & on a negative int is two's
// complement, and the table period is a power of two.
func wsin(t float32) float32 {
	return sinTab[int(t*sinScale)&2047]
}

// tileSample bilinearly samples the baked tile. u and v are in texels and wrap,
// so the surface never shows a seam where the tile repeats. The floor is done
// with a truncation and one compare rather than a float64 round trip: this runs
// four times per sampled pixel.
func tileSample(u, v float32) float32 {
	ix := int(u)
	if float32(ix) > u {
		ix--
	}
	iy := int(v)
	if float32(iy) > v {
		iy--
	}
	fx := u - float32(ix)
	fy := v - float32(iy)
	x0 := ix & (snowTileN - 1)
	y0 := iy & (snowTileN - 1)
	x1 := (x0 + 1) & (snowTileN - 1)
	y1 := (y0 + 1) & (snowTileN - 1)
	r0 := y0 * snowTileN
	r1 := y1 * snowTileN
	a := snowTile[r0+x0]
	b := snowTile[r0+x1]
	c := snowTile[r1+x0]
	d := snowTile[r1+x1]
	top := a + (b-a)*fx
	bot := c + (d-c)*fx
	return top + (bot-top)*fy
}

// tileNear is the nearest-texel version, for detail finer than the sampling
// grid where interpolating would only smooth away the grain.
func tileNear(u, v float32) float32 {
	ix := int(u)
	if float32(ix) > u {
		ix--
	}
	iy := int(v)
	if float32(iy) > v {
		iy--
	}
	return snowTile[(iy&(snowTileN-1))*snowTileN+(ix&(snowTileN-1))]
}

// snowTex returns a brightness offset in 8-bit units for a point on the snow.
// fp is the world size of one pixel in metres; near is the distance fade.
func snowTex(wx, wz, fp, near float32) float32 {
	// the pattern comes and goes across the mountain rather than covering it
	// evenly, which is what stops it reading as a printed texture
	n := near * (0.52 + 0.48*wsin(wx*0.037+wz*0.021+1.2))
	if n < 0.004 {
		return 0
	}
	v := float32(0)
	// drift fronts: the broad undulation that makes a slope read as wind-worked.
	// Two samples carry the whole surface: the tile already contains ridges and
	// crust inside itself, so each scale adds a decade of detail, not one octave.
	if fp < 34 {
		k := (1 - sstep(12, 34, fp)) * n
		v += k * 7.5 * (tileSample(wx*0.0262+13, wz*0.0262+71) - 0.5)
	}
	// sastrugi and crust
	if fp < 2.4 {
		k := (1 - sstep(0.7, 2.4, fp)) * n
		v += k * 12.0 * (tileSample(wx*0.58+17, wz*0.58+93) - 0.5)
	}
	// crystals: nearest-sampled on purpose. At this size the grain is finer than
	// a pixel and the hard sampling is what makes it glitter instead of blur.
	if fp < 0.42 {
		k := (1 - sstep(0.12, 0.42, fp)) * n
		v += k * 9.0 * (tileNear(wx*2.45+5, wz*2.45+41) - 0.5)
	}
	// corduroy: the machine-worked ridge line on the piste, 55 cm apart
	az := absf(wz)
	if fp < 0.26 && az < 18 {
		k := (1 - sstep(0.09, 0.26, fp)) * n * (1 - sstep(13, 18, az))
		v += k * 1.9 * wsin(wz*11.4)
	}
	return v
}

// snowGlint is loose crystal catching the low sun: sparse, world-anchored and
// sized from the pixel footprint so a glint is always a couple of pixels wide
// however far away the surface is. It is what makes snow sparkle rather than
// glow.
func snowGlint(wx, wz, fp, ny, near float32) float32 {
	if ny < 0.78 || near < 0.5 || fp > 0.10 {
		return 0
	}
	cell := fp*2.4 + 0.010
	iv := 1 / cell
	h := hashF(int32(wx*iv), int32(wz*iv))
	if h < 0.905 {
		return 0
	}
	k := (h - 0.905) * 10.5
	return k * k * clamp((ny-0.78)*5, 0, 1) * near * 5.5
}
