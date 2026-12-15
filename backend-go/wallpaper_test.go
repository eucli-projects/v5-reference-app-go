package main

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
)

const samplePNGDataURL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0x8AAAAASUVORK5CYII="

func TestWallpaperFileLifecycleAndValidation(t *testing.T) {
	dir := t.TempDir()
	relPath := "wallpapers/wp_test_01.png"

	if err := writeWallpaperFile(dir, relPath, samplePNGDataURL); err != nil {
		t.Fatalf("writeWallpaperFile failed: %v", err)
	}
	got, err := readWallpaperFile(dir, relPath)
	if err != nil {
		t.Fatalf("readWallpaperFile failed: %v", err)
	}
	if got != samplePNGDataURL {
		t.Fatalf("dataURL mismatch: got %q, want %q", got, samplePNGDataURL)
	}
	if err := removeWallpaperFile(dir, relPath); err != nil {
		t.Fatalf("removeWallpaperFile failed: %v", err)
	}
	if _, err := readWallpaperFile(dir, relPath); err == nil {
		t.Fatal("expected readWallpaperFile after delete to fail")
	}
	if err := removeWallpaperFile(dir, relPath); err != nil {
		t.Fatalf("idempotent delete failed: %v", err)
	}

	invalidCases := []struct {
		name    string
		relPath string
		dataURL string
	}{
		{"traversal", "../outside.png", samplePNGDataURL},
		{"wrong dir", "images/a.png", samplePNGDataURL},
		{"bad ext", "wallpapers/a.svg", samplePNGDataURL},
		{"mime mismatch", "wallpapers/a.webp", samplePNGDataURL},
		{"not base64", "wallpapers/a.png", "data:image/png,plain"},
		{"bad base64", "wallpapers/a.png", "data:image/png;base64,!!!not-base64!!!"},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			if err := writeWallpaperFile(dir, tc.relPath, tc.dataURL); err == nil {
				t.Fatalf("expected invalid case %s to fail", tc.name)
			}
		})
	}
}

func TestSettingsPartialMergeAndWallpaperRPC(t *testing.T) {
	t.Setenv("FW_APP_DATA_DIR", t.TempDir())
	svc, err := newService()
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.ensureReady(); err != nil {
		t.Fatal(err)
	}

	const sessionToken = "wallpaper-rpc-token"
	ts := httptest.NewServer(newHTTPHandler(sessionToken, svc))
	defer ts.Close()

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "?token=" + sessionToken
	conn, wsResp, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if wsResp != nil && wsResp.Body != nil {
		defer func() { _ = wsResp.Body.Close() }()
	}
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()

	call := func(id, method string, params any) responseFrame {
		rawParams, marshalErr := json.Marshal(params)
		if marshalErr != nil {
			t.Fatal(marshalErr)
		}
		if writeErr := conn.WriteJSON(requestFrame{ID: id, Type: "request", Method: method, Params: rawParams}); writeErr != nil {
			t.Fatal(writeErr)
		}
		var reply responseFrame
		if readErr := conn.ReadJSON(&reply); readErr != nil {
			t.Fatal(readErr)
		}
		return reply
	}

	if res := call("1", "reference.settings.save", map[string]any{
		"message": "keep-this-message",
		"theme":   map[string]any{"activePresetId": "sakura-night"},
	}); !res.OK {
		t.Fatalf("save message+theme failed: %+v", res.Error)
	}

	// 只保存 wallpaper 时不得覆盖已有 message 与 theme。
	if res := call("2", "reference.settings.save", map[string]any{
		"wallpaper": map[string]any{"enabled": true, "activeId": "builtin-aurora-ribbon"},
	}); !res.OK {
		t.Fatalf("save wallpaper failed: %+v", res.Error)
	}

	got := call("3", "reference.settings.get", map[string]any{})
	if !got.OK {
		t.Fatalf("settings.get failed: %+v", got.Error)
	}
	resultMap, ok := got.Result.(map[string]any)
	if !ok || resultMap["message"] != "keep-this-message" {
		t.Fatalf("message lost after partial save: %+v", got.Result)
	}
	themeMap, ok := resultMap["theme"].(map[string]any)
	if !ok || themeMap["activePresetId"] != "sakura-night" {
		t.Fatalf("theme lost after partial save: %+v", got.Result)
	}
	wpMap, ok := resultMap["wallpaper"].(map[string]any)
	if !ok || wpMap["activeId"] != "builtin-aurora-ribbon" {
		t.Fatalf("wallpaper missing after partial save: %+v", got.Result)
	}

	relPath := "wallpapers/rpc_sample.png"
	if res := call("4", "reference.wallpaper.write", map[string]any{
		"relPath": relPath,
		"dataUrl": samplePNGDataURL,
	}); !res.OK {
		t.Fatalf("wallpaper.write failed: %+v", res.Error)
	}

	readRes := call("5", "reference.wallpaper.read", map[string]any{"relPath": relPath})
	if !readRes.OK {
		t.Fatalf("wallpaper.read failed: %+v", readRes.Error)
	}
	readMap, ok := readRes.Result.(map[string]any)
	if !ok || readMap["dataUrl"] != samplePNGDataURL {
		t.Fatalf("wallpaper.read mismatch: %+v", readRes.Result)
	}

	if res := call("6", "reference.wallpaper.delete", map[string]any{"relPath": relPath}); !res.OK {
		t.Fatalf("wallpaper.delete failed: %+v", res.Error)
	}
}
