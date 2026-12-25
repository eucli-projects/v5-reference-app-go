package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	dataSchemaVersion = 1
	dataVersion       = 1
	defaultMessage    = "Hello from v5-reference-app-go"
	settingsFile      = "settings.json"
	metaFile          = "_meta.json"
	migrationsFile    = "_migrations.json"
)

type service struct {
	dataDir string
	mu      sync.Mutex
}

type requestFrame struct {
	ID     string          `json:"id"`
	Type   string          `json:"type"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

type responseFrame struct {
	ID     string         `json:"id"`
	Type   string         `json:"type"`
	OK     bool           `json:"ok"`
	Result any            `json:"result,omitempty"`
	Error  map[string]any `json:"error,omitempty"`
}

type appSettings struct {
	SchemaVersion int             `json:"schemaVersion"`
	DataVersion   int             `json:"dataVersion"`
	Message       string          `json:"message"`
	Theme         json.RawMessage `json:"theme,omitempty"`
	Wallpaper     json.RawMessage `json:"wallpaper,omitempty"`
	UpdatedAt     string          `json:"updatedAt"`
}

type settingsPatch struct {
	Message   *string         `json:"message"`
	Theme     json.RawMessage `json:"theme"`
	Wallpaper json.RawMessage `json:"wallpaper"`
}

type metaDoc struct {
	SchemaVersion int    `json:"schemaVersion"`
	DataVersion   int    `json:"dataVersion"`
	UpdatedAt     string `json:"updatedAt"`
}

type migrationsLedger struct {
	SchemaVersion int              `json:"schemaVersion"`
	DataVersion   int              `json:"dataVersion"`
	Applied       []migrationEntry `json:"applied"`
}

type migrationEntry struct {
	ID          string `json:"id"`
	FromVersion int    `json:"fromVersion"`
	ToVersion   int    `json:"toVersion"`
	Description string `json:"description"`
	AppliedAt   string `json:"appliedAt"`
}

func main() {
	if err := run(); err != nil {
		log.Printf("fatal %v", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := parseRuntimeConfig(os.Args[1:], os.LookupEnv)
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			fmt.Println("usage: v5-reference-app-go-backend -data-dir <dir> -token <token> [-port <0|1024-65535>]")
			return nil
		}
		return err
	}

	dirLock, err := acquireDataDirLock(cfg.DataDir)
	if err != nil {
		return err
	}
	defer func() { _ = dirLock.Close() }()

	svc := &service{dataDir: cfg.DataDir}
	if err := svc.ensureReady(); err != nil {
		return err
	}

	bindAddr := fmt.Sprintf("127.0.0.1:%d", cfg.Port)
	listener, err := net.Listen("tcp", bindAddr)
	if err != nil {
		return fmt.Errorf("failed to bind local websocket %s: %w", bindAddr, err)
	}

	server := &http.Server{Handler: newHTTPHandler(cfg.Token, svc)}

	addr := listener.Addr().(*net.TCPAddr)
	if err := writeReady(addr.Port); err != nil {
		return err
	}
	log.Printf("ready {\"url\":\"ws://127.0.0.1:%d\"}", addr.Port)

	return server.Serve(listener)
}

func newHTTPHandler(token string, svc *service) http.Handler {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("token") != token {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		go handleConnection(conn, svc)
	})
}

func newService() (*service, error) {
	dataDir := strings.TrimSpace(os.Getenv("FW_APP_DATA_DIR"))
	if dataDir == "" {
		return nil, errors.New("v5-reference-app-go backend missing FW_APP_DATA_DIR")
	}
	abs, err := filepath.Abs(dataDir)
	if err != nil {
		return nil, fmt.Errorf("resolve data dir failed: %w", err)
	}
	return &service{dataDir: abs}, nil
}

func handleConnection(conn *websocket.Conn, svc *service) {
	defer func() { _ = conn.Close() }()
	for {
		var frame requestFrame
		if err := conn.ReadJSON(&frame); err != nil {
			return
		}
		if frame.ID == "" || frame.Type != "request" {
			continue
		}

		result, err := svc.dispatchSafe(frame.Method, frame.Params)
		response := responseFrame{ID: frame.ID, Type: "response", OK: err == nil, Result: result}
		if err != nil {
			response.Error = map[string]any{"message": err.Error()}
		}
		_ = conn.WriteJSON(response)
	}
}

func (svc *service) dispatchSafe(method string, params json.RawMessage) (result any, err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("request handler panic: %v", recovered)
		}
	}()
	return svc.dispatch(method, params)
}

func (svc *service) dispatch(method string, params json.RawMessage) (any, error) {
	svc.mu.Lock()
	defer svc.mu.Unlock()

	switch method {
	case "reference.health":
		return map[string]any{
			"ok":            true,
			"schemaVersion": dataSchemaVersion,
			"dataVersion":   dataVersion,
			"dataDir":       svc.dataDir,
			"time":          nowText(),
		}, nil
	case "reference.echo":
		var payload any
		if len(params) > 0 {
			if err := json.Unmarshal(params, &payload); err != nil {
				return nil, fmt.Errorf("invalid echo payload: %w", err)
			}
		}
		return map[string]any{"echo": payload}, nil
	case "reference.settings.get":
		return svc.readSettings()
	case "reference.settings.save":
		var patch settingsPatch
		if len(params) > 0 {
			if err := json.Unmarshal(params, &patch); err != nil {
				return nil, fmt.Errorf("invalid settings payload: %w", err)
			}
		}
		return svc.updateSettings(patch)
	case "reference.wallpaper.write":
		var payload struct {
			RelPath string `json:"relPath"`
			DataURL string `json:"dataUrl"`
		}
		if err := json.Unmarshal(params, &payload); err != nil {
			return nil, fmt.Errorf("invalid wallpaper write payload: %w", err)
		}
		if err := writeWallpaperFile(svc.dataDir, payload.RelPath, payload.DataURL); err != nil {
			return nil, err
		}
		return map[string]any{"ok": true, "relPath": payload.RelPath}, nil
	case "reference.wallpaper.read":
		var payload struct {
			RelPath string `json:"relPath"`
		}
		if err := json.Unmarshal(params, &payload); err != nil {
			return nil, fmt.Errorf("invalid wallpaper read payload: %w", err)
		}
		dataURL, err := readWallpaperFile(svc.dataDir, payload.RelPath)
		if err != nil {
			return nil, err
		}
		return map[string]any{"relPath": payload.RelPath, "dataUrl": dataURL}, nil
	case "reference.wallpaper.delete":
		var payload struct {
			RelPath string `json:"relPath"`
		}
		if err := json.Unmarshal(params, &payload); err != nil {
			return nil, fmt.Errorf("invalid wallpaper delete payload: %w", err)
		}
		if err := removeWallpaperFile(svc.dataDir, payload.RelPath); err != nil {
			return nil, err
		}
		return map[string]any{"ok": true, "relPath": payload.RelPath}, nil
	default:
		return nil, fmt.Errorf("unknown method: %s", method)
	}
}

func (svc *service) ensureReady() error {
	if err := os.MkdirAll(svc.dataDir, 0o755); err != nil {
		return err
	}
	if err := ensureWritable(svc.dataDir); err != nil {
		return err
	}
	if err := svc.runMigrations(); err != nil {
		return err
	}
	settingsPath := filepath.Join(svc.dataDir, settingsFile)
	if _, err := os.Stat(settingsPath); errors.Is(err, os.ErrNotExist) {
		_, err = svc.saveSettings(defaultMessage)
		return err
	} else if err != nil {
		return fmt.Errorf("stat settings failed: %w", err)
	}
	if _, err := svc.readSettings(); err != nil {
		return fmt.Errorf("read settings failed: %w", err)
	}
	return nil
}

func (svc *service) runMigrations() error {
	ledger := migrationsLedger{SchemaVersion: dataSchemaVersion, DataVersion: dataVersion, Applied: []migrationEntry{}}
	path := filepath.Join(svc.dataDir, migrationsFile)
	if bytes, err := os.ReadFile(path); err == nil {
		if err := json.Unmarshal(bytes, &ledger); err != nil {
			return fmt.Errorf("read migrations ledger failed: %w", err)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("read migrations ledger failed: %w", err)
	}

	if ledger.DataVersion > dataVersion {
		return fmt.Errorf("data version %d is newer than supported version %d", ledger.DataVersion, dataVersion)
	}
	ledger.SchemaVersion = dataSchemaVersion
	ledger.DataVersion = dataVersion
	if ledger.Applied == nil {
		ledger.Applied = []migrationEntry{}
	}
	if err := writeJSON(path, ledger); err != nil {
		return err
	}
	return writeJSON(filepath.Join(svc.dataDir, metaFile), metaDoc{SchemaVersion: dataSchemaVersion, DataVersion: dataVersion, UpdatedAt: nowText()})
}

func (svc *service) readSettings() (appSettings, error) {
	var settings appSettings
	if err := readJSON(filepath.Join(svc.dataDir, settingsFile), &settings); err != nil {
		return appSettings{}, err
	}
	return settings, nil
}

func (svc *service) saveSettings(message string) (appSettings, error) {
	return svc.updateSettings(settingsPatch{Message: &message})
}

func (svc *service) updateSettings(patch settingsPatch) (appSettings, error) {
	current, err := svc.readSettings()
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return appSettings{}, err
		}
		current = appSettings{
			SchemaVersion: dataSchemaVersion,
			DataVersion:   dataVersion,
			Message:       defaultMessage,
		}
	}
	current.SchemaVersion = dataSchemaVersion
	current.DataVersion = dataVersion
	if patch.Message != nil {
		current.Message = strings.TrimSpace(*patch.Message)
	}
	if strings.TrimSpace(current.Message) == "" {
		current.Message = defaultMessage
	}
	if len(patch.Theme) > 0 && string(patch.Theme) != "null" {
		current.Theme = patch.Theme
	}
	if len(patch.Wallpaper) > 0 && string(patch.Wallpaper) != "null" {
		current.Wallpaper = patch.Wallpaper
	}
	current.UpdatedAt = nowText()
	if err := writeJSON(filepath.Join(svc.dataDir, settingsFile), current); err != nil {
		return appSettings{}, err
	}
	return current, nil
}

func writeReady(port int) error {
	ready := map[string]any{
		"type": "ready",
		"ipc": map[string]any{
			"mode":            "direct",
			"transport":       "local-websocket",
			"url":             fmt.Sprintf("ws://127.0.0.1:%d", port),
			"protocolVersion": 1,
		},
	}
	line, err := json.Marshal(ready)
	if err != nil {
		return fmt.Errorf("marshal ready frame failed: %w", err)
	}
	fmt.Println(string(line))
	return nil
}

func readJSON(path string, target any) error {
	bytes, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(bytes, target)
}

func writeJSON(path string, value any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	bytes, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, append(bytes, '\n'), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func ensureWritable(dir string) error {
	path := filepath.Join(dir, ".fw-reference-write-test")
	if err := os.WriteFile(path, []byte("ok"), 0o644); err != nil {
		return fmt.Errorf("data dir is not writable: %w", err)
	}
	_ = os.Remove(path)
	return nil
}

func nowText() string {
	return time.Now().UTC().Format(time.RFC3339)
}
