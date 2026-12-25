package frozen

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"

	"v5-reference-app-go-devtools/common/toolutil"
)

const (
	frozenSchemaVersion = 1
	frozenDataVersion   = 1
	frozenDefaultMsg    = "Hello from v5-reference-app-go"
)

// CorruptVariants lists all frozen corrupt/legacy sidecar fixtures.
var CorruptVariants = []string{
	"corrupt-settings",
	"corrupt-migrations",
	"future-version",
}

// GenerateCorruptAndLegacy writes isolated, frozen corrupt and future-version fixtures
// without importing any host product packages (DATA-08).
func GenerateCorruptAndLegacy(outDir, timestampISO string, custom map[string]any) error {
	variants, err := resolveVariants(custom)
	if err != nil {
		return err
	}
	for _, variant := range variants {
		if err := writeVariant(outDir, variant, timestampISO); err != nil {
			return err
		}
	}
	return nil
}

func resolveVariants(custom map[string]any) ([]string, error) {
	if len(custom) == 0 {
		return append([]string(nil), CorruptVariants...), nil
	}
	raw, ok := custom["variant"]
	if !ok || raw == nil {
		return append([]string(nil), CorruptVariants...), nil
	}
	variant, ok := raw.(string)
	if !ok {
		return nil, fmt.Errorf("corrupt-and-legacy 的 variant 必须是字符串")
	}
	trimmed := strings.TrimSpace(variant)
	if trimmed == "" || trimmed == "all-variants" {
		return append([]string(nil), CorruptVariants...), nil
	}
	for _, allowed := range CorruptVariants {
		if trimmed == allowed {
			return []string{trimmed}, nil
		}
	}
	return nil, fmt.Errorf("未知异常变体 %q（可选: all-variants | %s）", trimmed, strings.Join(CorruptVariants, " | "))
}

func writeVariant(outDir, variant, timestampISO string) error {
	dir := filepath.Join(outDir, variant)
	metaDoc := map[string]any{
		"schemaVersion": frozenSchemaVersion,
		"dataVersion":   frozenDataVersion,
		"updatedAt":     timestampISO,
	}
	migrationsDoc := map[string]any{
		"schemaVersion": frozenSchemaVersion,
		"dataVersion":   frozenDataVersion,
		"applied":       []any{},
	}
	settingsDoc := map[string]any{
		"schemaVersion": frozenSchemaVersion,
		"dataVersion":   frozenDataVersion,
		"message":       frozenDefaultMsg,
		"updatedAt":     timestampISO,
	}

	switch variant {
	case "corrupt-settings":
		if err := writeFrozenJSON(filepath.Join(dir, "_meta.json"), metaDoc); err != nil {
			return err
		}
		if err := writeFrozenJSON(filepath.Join(dir, "_migrations.json"), migrationsDoc); err != nil {
			return err
		}
		return toolutil.AtomicWriteFile(
			filepath.Join(dir, "settings.json"),
			[]byte(`{"schemaVersion":1,"message":"truncated`),
			0o644,
		)
	case "corrupt-migrations":
		return toolutil.AtomicWriteFile(
			filepath.Join(dir, "_migrations.json"),
			[]byte(`{"schemaVersion":1,"applied":[`),
			0o644,
		)
	case "future-version":
		futureMigrations := map[string]any{
			"schemaVersion": frozenSchemaVersion,
			"dataVersion":   frozenDataVersion + 1,
			"applied":       []any{},
		}
		if err := writeFrozenJSON(filepath.Join(dir, "_migrations.json"), futureMigrations); err != nil {
			return err
		}
		return writeFrozenJSON(filepath.Join(dir, "settings.json"), settingsDoc)
	default:
		return fmt.Errorf("unsupported frozen variant: %s", variant)
	}
}

func writeFrozenJSON(path string, value any) error {
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	raw = append(raw, '\n')
	return toolutil.AtomicWriteFile(path, raw, 0o644)
}
