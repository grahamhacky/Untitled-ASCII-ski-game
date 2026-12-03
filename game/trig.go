package game

import "math"

func sin64(a float64) float64 { return math.Sin(a) }
func cos64(a float64) float64 { return math.Cos(a) }
func sqrt64(a float64) float64 {
	return math.Sqrt(a)
}

func sinf(a float32) float32 { return float32(math.Sin(float64(a))) }
func cosf(a float32) float32 { return float32(math.Cos(float64(a))) }
func sqrtf(a float32) float32 {
	return float32(math.Sqrt(float64(a)))
}
