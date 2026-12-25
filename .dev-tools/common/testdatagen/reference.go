package testdatagen

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"v5-reference-app-go-devtools/common/testdatagen/frozen"
)

const (
	appDataSchemaVersion  = 1
	appDataVersion        = 1
	appDefaultMessage     = "Hello from v5-reference-app-go"
	appCustomDemoMessage  = "Template showcase message from eucli-testdata"
	appTimestampFormatISO = "2006-01-02T15:04:05.000Z"
)

// HighRiskCorpus provides deterministic edge-case strings for property/fuzz/curated topics.
var HighRiskCorpus = []string{
	"",
	"   ",
	"中文与 emoji 🐉 测试",
	"line1\nline2\t\"quoted\"\\'slash\\",
	"../traversal/attempt",
	"__proto__",
	"constructor",
}

// NewReferenceRegistry constructs the v5-reference-app-go test-data registry on top of
// the eucli-test-base engine: real sidecar base files, custom message injection, deterministic
// stress batches, and frozen corrupt/future-version negative fixtures.
func NewReferenceRegistry() *Registry {
	reg := NewRegistry(seedReferenceBaseFiles)

	reg.RegisterTopic(TopicAtom{
		Name:        "base",
		Description: "最小可启动基底：_meta.json、_migrations.json 与默认 settings.json（--append 仅核验复用）",
		Run:         verifyBaseFilesPresent,
	})

	reg.RegisterTopic(TopicAtom{
		Name:        "custom-inject",
		Description: "按 --custom-json / --custom-file 定向注入 settings.json 的 message",
		Run:         runCustomInjectTopic,
	})

	reg.RegisterTopic(TopicAtom{
		Name:        "stress",
		Description: "受控固定种子随机规模批次（写入 batches/<batch>/stress.json，不篡改已有文件）",
		Run: func(ctx *AtomContext) error {
			items := make([]map[string]any, 0, ctx.Scale)
			for i := 0; i < ctx.Scale; i++ {
				items = append(items, map[string]any{
					"id":     fmt.Sprintf("%s-rand-%03d", ctx.BatchPrefix, i+1),
					"weight": ctx.RNG.IntN(1000),
					"tag":    HighRiskCorpus[ctx.RNG.IntN(len(HighRiskCorpus))],
				})
			}
			return ctx.WriteJSON(fmt.Sprintf("batches/%s/stress.json", ctx.BatchPrefix), map[string]any{
				"batch": ctx.BatchPrefix,
				"count": len(items),
				"items": items,
			})
		},
	})

	reg.RegisterTopic(TopicAtom{
		Name:          "corrupt-and-legacy",
		Description:   "冻结异常与未来版本样本（corrupt-settings / corrupt-migrations / future-version）",
		StandaloneRaw: true,
		Run: func(ctx *AtomContext) error {
			return frozen.GenerateCorruptAndLegacy(ctx.OutDir, ctx.Clock.Format(appTimestampFormatISO), ctx.Custom)
		},
	})

	reg.RegisterPreset(Preset{
		Name:        "fresh-empty",
		Description: "空白可启动基底（_meta.json、_migrations.json 与默认 settings.json）",
		Topics:      []string{"base"},
	})
	reg.RegisterPreset(Preset{
		Name:        "custom-demo",
		Description: "演示态：在基底之上注入确定性示例设置消息",
		Topics:      []string{"base", "custom-inject"},
	})
	reg.RegisterPreset(Preset{
		Name:        "minimal",
		Description: "最小可启动基底（等同 fresh-empty）",
		Topics:      []string{"base"},
	})
	reg.RegisterPreset(Preset{
		Name:        "showcase",
		Description: "基底 + 示例设置消息（等同 custom-demo）",
		Topics:      []string{"base", "custom-inject"},
	})
	reg.RegisterPreset(Preset{
		Name:        "stress",
		Description: "基底 + 受控随机批量样本",
		Topics:      []string{"base", "stress"},
	})
	reg.RegisterPreset(Preset{
		Name:        "corrupt-and-legacy",
		Description: "冻结损坏配置与未来版本故障反证样本",
		Topics:      []string{"corrupt-and-legacy"},
	})
	return reg
}

func seedReferenceBaseFiles(ctx *AtomContext) error {
	ts := ctx.Clock.Format(appTimestampFormatISO)
	if err := ctx.WriteJSON("_meta.json", map[string]any{
		"schemaVersion": appDataSchemaVersion,
		"dataVersion":   appDataVersion,
		"updatedAt":     ts,
	}); err != nil {
		return err
	}
	if err := ctx.WriteJSON("_migrations.json", map[string]any{
		"schemaVersion": appDataSchemaVersion,
		"dataVersion":   appDataVersion,
		"applied":       []any{},
	}); err != nil {
		return err
	}
	return ctx.WriteJSON("settings.json", map[string]any{
		"schemaVersion": appDataSchemaVersion,
		"dataVersion":   appDataVersion,
		"message":       appDefaultMessage,
		"updatedAt":     ts,
	})
}

func verifyBaseFilesPresent(ctx *AtomContext) error {
	for _, name := range []string{"_meta.json", "_migrations.json", "settings.json"} {
		p := filepath.Join(ctx.OutDir, name)
		raw, err := os.ReadFile(p)
		if err != nil {
			return fmt.Errorf("缺少基底文件 %s: %w", name, err)
		}
		var doc map[string]any
		if err := json.Unmarshal(raw, &doc); err != nil {
			return fmt.Errorf("基底文件 %s JSON 损坏: %w", name, err)
		}
	}
	return nil
}

func runCustomInjectTopic(ctx *AtomContext) error {
	msg, err := resolveCustomInjectMessage(ctx.Custom)
	if err != nil {
		return err
	}
	settingsPath := filepath.Join(ctx.OutDir, "settings.json")
	raw, err := os.ReadFile(settingsPath)
	if err != nil {
		return fmt.Errorf("读取基底 settings.json 失败: %w", err)
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		return fmt.Errorf("解析 settings.json 失败: %w", err)
	}
	doc["schemaVersion"] = appDataSchemaVersion
	doc["dataVersion"] = appDataVersion
	doc["message"] = msg
	doc["updatedAt"] = ctx.Clock.Format(appTimestampFormatISO)
	return ctx.WriteJSON("settings.json", doc)
}

func resolveCustomInjectMessage(custom map[string]any) (string, error) {
	if len(custom) == 0 {
		return appCustomDemoMessage, nil
	}
	for k := range custom {
		if k != "message" {
			return "", fmt.Errorf("custom-inject 仅支持 message 字段，出现未知字段 %q", k)
		}
	}
	raw, ok := custom["message"]
	if !ok {
		return "", fmt.Errorf("custom-inject 缺少非空 message 字段")
	}
	msg, ok := raw.(string)
	if !ok || strings.TrimSpace(msg) == "" {
		return "", fmt.Errorf("custom-inject 的 message 必须是非空字符串")
	}
	return strings.TrimSpace(msg), nil
}
