package main

import (
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// 壁纸素材落在数据目录：<dataDir>/wallpapers/<id>.<ext>。
// 元数据（预设清单、取景视角与当前激活项）保存在 settings.json，本文件仅负责素材读写与路径校验。
const (
	wallpaperDirName  = "wallpapers"
	wallpaperMaxBytes = 12 << 20
)

var wallpaperIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

var wallpaperMimeByExt = map[string]string{
	"png":  "image/png",
	"jpg":  "image/jpeg",
	"jpeg": "image/jpeg",
	"webp": "image/webp",
	"gif":  "image/gif",
}

type wallpaperAsset struct {
	name string
	ext  string
}

func parseWallpaperRelPath(relPath string) (wallpaperAsset, error) {
	normalized := strings.TrimSpace(filepath.ToSlash(relPath))
	parts := strings.Split(normalized, "/")
	if len(parts) != 2 || parts[0] != wallpaperDirName {
		return wallpaperAsset{}, errors.New("invalid wallpaper relPath")
	}
	file := parts[1]
	dot := strings.LastIndex(file, ".")
	if dot <= 0 || dot == len(file)-1 {
		return wallpaperAsset{}, errors.New("invalid wallpaper file name")
	}
	id := file[:dot]
	ext := strings.ToLower(file[dot+1:])
	if !wallpaperIDPattern.MatchString(id) {
		return wallpaperAsset{}, errors.New("invalid wallpaper id")
	}
	if _, ok := wallpaperMimeByExt[ext]; !ok {
		return wallpaperAsset{}, errors.New("unsupported wallpaper format")
	}
	return wallpaperAsset{name: file, ext: ext}, nil
}

func parseWallpaperDataURL(dataURL string) (string, string, error) {
	raw := strings.TrimSpace(dataURL)
	if !strings.HasPrefix(raw, "data:") {
		return "", "", errors.New("wallpaper content must be a data url")
	}
	comma := strings.Index(raw, ",")
	if comma <= 0 {
		return "", "", errors.New("wallpaper data url missing payload")
	}
	header := raw[len("data:"):comma]
	payload := raw[comma+1:]
	lowerHeader := strings.ToLower(header)
	if !strings.HasSuffix(lowerHeader, ";base64") {
		return "", "", errors.New("wallpaper data url must be base64 encoded")
	}
	mime := strings.TrimSpace(lowerHeader[:len(lowerHeader)-len(";base64")])
	if mime == "" || payload == "" {
		return "", "", errors.New("wallpaper mime or payload is empty")
	}
	return mime, payload, nil
}

func wallpaperFilePath(dataDir string, asset wallpaperAsset) string {
	return filepath.Join(dataDir, wallpaperDirName, asset.name)
}

func writeWallpaperFile(dataDir, relPath, dataURL string) error {
	asset, err := parseWallpaperRelPath(relPath)
	if err != nil {
		return err
	}
	mime, payload, err := parseWallpaperDataURL(dataURL)
	if err != nil {
		return err
	}
	if wallpaperMimeByExt[asset.ext] != mime {
		return errors.New("wallpaper extension does not match image mime type")
	}
	decoded, err := base64.StdEncoding.DecodeString(payload)
	if err != nil || len(decoded) == 0 {
		return errors.New("failed to decode wallpaper base64 payload")
	}
	if len(decoded) > wallpaperMaxBytes {
		return fmt.Errorf("wallpaper exceeds %dMB limit", wallpaperMaxBytes>>20)
	}
	dir := filepath.Join(dataDir, wallpaperDirName)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	dest := wallpaperFilePath(dataDir, asset)
	tmp := dest + ".tmp"
	if err := os.WriteFile(tmp, decoded, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, dest)
}

func readWallpaperFile(dataDir, relPath string) (string, error) {
	asset, err := parseWallpaperRelPath(relPath)
	if err != nil {
		return "", err
	}
	raw, err := os.ReadFile(wallpaperFilePath(dataDir, asset))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", errors.New("wallpaper file not found")
		}
		return "", err
	}
	if len(raw) == 0 {
		return "", errors.New("wallpaper file is empty")
	}
	mime := wallpaperMimeByExt[asset.ext]
	return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw), nil
}

func removeWallpaperFile(dataDir, relPath string) error {
	asset, err := parseWallpaperRelPath(relPath)
	if err != nil {
		return err
	}
	if err := os.Remove(wallpaperFilePath(dataDir, asset)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}
