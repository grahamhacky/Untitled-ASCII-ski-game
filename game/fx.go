package game

import (
	"math"
	"runtime"
	"sync"
)

// bayer4 is a 4x4 ordered-dither offset in units of one 8-bit level. The sky is
// a very smooth gradient, and without this the 8-bit output bands visibly.
var bayer4 = [16]float32{
	-0.500, 0.000, -0.375, 0.125,
	0.250, -0.250, 0.375, -0.125,
	-0.375, 0.125, -0.500, 0.000,
	0.375, -0.125, 0.250, -0.250,
}

// post applies the vignette and the colour grade to the rendered scene.
func (g *Game) post() {
	f := g.Scn
	if g.vig == nil || len(g.vig) != f.W*f.H {
		g.vig = make([]float32, f.W*f.H)
		cx := float32(f.W) * 0.5
		cy := float32(f.H) * 0.5
		for y := 0; y < f.H; y++ {
			for x := 0; x < f.W; x++ {
				dx := (float32(x) - cx) / cx
				dy := (float32(y) - cy) / cy
				d := float32(math.Sqrt(float64(dx*dx + dy*dy)))
				v := 1 - 0.13*float32(math.Pow(float64(maxf(0, d-0.55)/0.95), 2.0))
				g.vig[y*f.W+x] = clamp(v, 0, 1)
			}
		}
	}
	n := runtime.NumCPU()
	if n > 4 {
		n = 4
	}
	rows := (f.H + n - 1) / n
	var wg sync.WaitGroup
	for b := 0; b < n; b++ {
		y0 := b * rows
		y1 := y0 + rows
		if y1 > f.H {
			y1 = f.H
		}
		wg.Add(1)
		go func(y0, y1 int) {
			defer wg.Done()
			for y := y0; y < y1; y++ {
				pix := f.Pix[y*f.W : (y+1)*f.W]
				vrow := g.vig[y*f.W : (y+1)*f.W]
				for x := 0; x < f.W; x++ {
					c := pix[x]
					r := float32((c>>16)&0xff) / 255
					gg := float32((c>>8)&0xff) / 255
					b := float32(c&0xff) / 255
					v := vrow[x]
					r *= v
					gg *= v
					b *= v
					// split tone: cool shadows, warm highlights
					l := r*0.3 + gg*0.59 + b*0.11
					r += (0.5 - l) * 0.028
					b -= (0.5 - l) * 0.026
					// gentle S-curve and saturation
					l2 := r*0.3 + gg*0.59 + b*0.11
					r = (l2+(r-l2)*1.10-0.5)*1.045 + 0.5
					gg = (l2+(gg-l2)*1.10-0.5)*1.045 + 0.5
					b = (l2+(b-l2)*1.10-0.5)*1.045 + 0.5
					d := bayer4[(y&3)*4+(x&3)] / 255
					pix[x] = fromRGB(r+d, gg+d, b+d)
				}
			}
		}(y0, y1)
	}
	wg.Wait()
}
