package game

import "math"

// The snow surface texture is a function of world position only. That is the
// whole point: a screen-space pattern slides over the slope as the camera
// moves and reads as noise, while a pattern pinned to the mountain reads as
// snow you are travelling over.
//
// Each octave is faded out by the pixel footprint (metres per pixel) before it
// can alias, which is what keeps the far slope clean without touching it.

var sinTab [2048]float32
var sinScale float32

func init() {
	sinScale = 2048 / (2 * math.Pi)
	for i := range sinTab {
		sinTab[i] = float32(math.Sin(float64(i) / 2048 * 2 * math.Pi))
	}
}

// wsin is a table sine, fast enough to run several times per snow pixel.
// Negative arguments wrap correctly: Go's & on a negative int is two's
// complement, and the table period is a power of two.
func wsin(t float32) float32 {
	return sinTab[int(t*sinScale)&2047]
}

// snowTex returns a brightness offset in 8-bit units for a point on the snow.
// fp is the world size of one pixel in metres; near is the distance fade.
func snowTex(wx, wz, fp, near float32) float32 {
	v := float32(0)
	// wind texturing comes and goes across the mountain rather than covering
	// it evenly, which is what stops it reading as a printed pattern
	mask := 0.15 + 0.85*clamp(0.5+0.5*wsin(wx*0.083+wz*0.041+1.2), 0, 1)
	pat := 0.30 + 0.70*clamp(0.5+0.5*wsin(wx*0.19-wz*0.07+0.4), 0, 1)
	// sastrugi: wind-carved ridges. The phase wanders and the amplitude fades
	// along the ridge, so they never line up into stripes across the frame.
	if fp < 2.6 {
		k := (1 - sstep(0.9, 2.6, fp)) * clamp(near*1.5, 0, 1) * mask * pat
		ph := wx*0.36 + wz*0.14 + 1.9*wsin(wx*0.043+wz*0.019) + 1.1*wsin(wz*0.11)
		v += k * 2.4 * wsin(ph)
	}
	// melt chop: a shorter, crossed pattern, only right under the camera
	if fp < 0.55 {
		k := (1 - sstep(0.2, 0.55, fp)) * near * mask
		v += k * 1.5 * wsin(wx*1.31-wz*0.72+1.1*wsin(wx*0.4)) * (0.55 + 0.45*wsin(wx*0.083+wz*0.11))
	}
	// corduroy: the machine-worked ridge line on the piste, 55 cm apart
	az := absf(wz)
	if fp < 0.26 && az < 18 {
		k := (1 - sstep(0.09, 0.26, fp)) * near * (1 - sstep(13, 18, az))
		v += k * 1.9 * wsin(wz*11.4)
	}
	return v
}
