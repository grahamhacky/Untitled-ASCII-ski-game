//go:build amd64

package game

// expandRGB writes n RGBA pixels into dst from packed 0x00RRGGBB source words.
// Assembly because this runs on every frame and it is the one pixel loop in the
// renderer that is pure data movement: four pixels per SSE2 register, alpha
// OR-ed in as a constant.
func expandRGB(dst []byte, n int, src []uint32)
