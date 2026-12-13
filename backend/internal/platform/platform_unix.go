//go:build !windows

package platform

import "os/exec"

func HideProcess(_ *exec.Cmd)     {}
func HideStateDirectory(_ string) {}
