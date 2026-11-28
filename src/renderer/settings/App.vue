<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { AppConfig, HooksStatusInfo, SizePreset } from '@shared/types';

type TabId = 'general' | 'appearance' | 'interaction' | 'hooks' | 'ai';

const activeTab = ref<TabId>('general');
const config = ref<AppConfig | null>(null);
const hooksStatus = ref<HooksStatusInfo | null>(null);
const statusNotice = ref('');

async function loadAll() {
  config.value = await window.petApi.getConfig();
  hooksStatus.value = await window.petApi.getHooksStatus();
}

async function patchConfig(patch: Partial<AppConfig>) {
  config.value = await window.petApi.updateConfig(patch);
  if (patch.port !== undefined) {
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    hooksStatus.value = await window.petApi.getHooksStatus();
  }
  statusNotice.value = '已保存';
  window.setTimeout(() => {
    if (statusNotice.value === '已保存') statusNotice.value = '';
  }, 1500);
}

async function refreshHooksStatus() {
  hooksStatus.value = await window.petApi.getHooksStatus();
  statusNotice.value = '已刷新状态';
  window.setTimeout(() => {
    if (statusNotice.value === '已刷新状态') statusNotice.value = '';
  }, 1500);
}

async function resetDefaults() {
  config.value = await window.petApi.resetConfig();
  statusNotice.value = '已恢复默认设置';
}

async function installHooks() {
  hooksStatus.value = await window.petApi.installHooks();
  statusNotice.value = '已安装 Antigravity 插件';
}

async function uninstallHooks() {
  hooksStatus.value = await window.petApi.uninstallHooks();
  statusNotice.value = '已卸载插件';
}

onMounted(() => {
  void loadAll();
});
</script>

<template>
  <div class="shell" v-if="config">
    <aside class="sidebar">
      <div class="brand">
        <div class="title">Gemini娘桌宠</div>
        <div class="sub">Antigravity Pet v0.1</div>
      </div>
      <nav class="tabs">
        <button :class="{ active: activeTab === 'general' }" @click="activeTab = 'general'">常规</button>
        <button :class="{ active: activeTab === 'appearance' }" @click="activeTab = 'appearance'">外观与物理</button>
        <button :class="{ active: activeTab === 'interaction' }" @click="activeTab = 'interaction'">互动与台词</button>
        <button :class="{ active: activeTab === 'hooks' }" @click="activeTab = 'hooks'">Antigravity 联动</button>
        <button :class="{ active: activeTab === 'ai' }" @click="activeTab = 'ai'">AI 台词 (M2)</button>
      </nav>
      <div class="notice" v-if="statusNotice">{{ statusNotice }}</div>
    </aside>

    <main class="content">
      <section v-if="activeTab === 'general'" class="panel">
        <h2>常规设置</h2>
        <label class="field">
          <span>对你的称呼 ({user})</span>
          <input
            type="text"
            :value="config.userRef"
            maxlength="24"
            @change="patchConfig({ userRef: ($event.target as HTMLInputElement).value })"
          />
        </label>
        <label class="toggle">
          <input
            type="checkbox"
            :checked="config.autoLaunch"
            @change="patchConfig({ autoLaunch: ($event.target as HTMLInputElement).checked })"
          />
          <span>开机自启动（仅启动桌宠，不自动拉起 Antigravity）</span>
        </label>
        <div class="actions">
          <button class="btn" @click="window.petApi.openConfigDir()">打开配置目录</button>
          <button class="btn danger" @click="resetDefaults">一键恢复默认</button>
        </div>
      </section>

      <section v-if="activeTab === 'appearance'" class="panel">
        <h2>外观与物理</h2>
        <label class="field">
          <span>角色尺寸档位</span>
          <select
            :value="config.sizePreset"
            @change="patchConfig({ sizePreset: ($event.target as HTMLSelectElement).value as SizePreset })"
          >
            <option value="small">小 (160px)</option>
            <option value="medium">中 (220px)</option>
            <option value="large">大 (300px)</option>
          </select>
        </label>
        <label class="field">
          <span>微调缩放 ({{ config.scale.toFixed(2) }}x)</span>
          <input
            type="range"
            min="0.6"
            max="1.8"
            step="0.05"
            :value="config.scale"
            @change="patchConfig({ scale: Number(($event.target as HTMLInputElement).value) })"
          />
        </label>
        <label class="toggle">
          <input
            type="checkbox"
            :checked="config.gravityEnabled"
            @change="patchConfig({ gravityEnabled: ($event.target as HTMLInputElement).checked })"
          />
          <span>拖拽松手后重力落回任务栏（带弹跳）</span>
        </label>
      </section>

      <section v-if="activeTab === 'interaction'" class="panel">
        <h2>互动与台词</h2>
        <label class="toggle">
          <input
            type="checkbox"
            :checked="config.doNotDisturb"
            @change="patchConfig({ doNotDisturb: ($event.target as HTMLInputElement).checked })"
          />
          <span>免打扰模式（屏蔽普通气泡，waiting_user 仍会提醒）</span>
        </label>
        <label class="toggle">
          <input
            type="checkbox"
            :checked="config.streamSafeMode"
            @change="patchConfig({ streamSafeMode: ($event.target as HTMLInputElement).checked })"
          />
          <span>直播安全模式（仅使用 safe 台词，隐藏工具名与报错细节）</span>
        </label>
        <label class="field">
          <span>疑似等待批准判定阈值（秒）</span>
          <input
            type="number"
            min="3"
            max="120"
            :value="Math.round(config.waitingMaybeTimeoutMs / 1000)"
            @change="patchConfig({ waitingMaybeTimeoutMs: Number(($event.target as HTMLInputElement).value) * 1000 })"
          />
        </label>
      </section>

      <section v-if="activeTab === 'hooks'" class="panel">
        <h2>Antigravity 原生插件联动</h2>
        <label class="field">
          <span>本地事件监听端口</span>
          <input
            type="number"
            min="1024"
            max="65535"
            :value="config.port"
            @change="patchConfig({ port: Number(($event.target as HTMLInputElement).value) })"
          />
        </label>
        <div class="card" v-if="hooksStatus">
          <div>插件状态：<strong>{{ hooksStatus.installed ? '已安装' : '未安装' }}</strong></div>
          <div class="mono">路径：{{ hooksStatus.target }}</div>
          <div v-if="hooksStatus.installed">
            插件端口：{{ hooksStatus.port }} · PreToolUse：{{ hooksStatus.pretoolDecision }}
          </div>
          <div style="margin-top: 6px; padding-top: 6px; border-top: 1px solid #334155;">
            本地监听：
            <strong :style="{ color: hooksStatus.serverListening ? '#86efac' : '#fca5a5' }">
              {{
                hooksStatus.serverListening
                  ? `监听中 (127.0.0.1:${hooksStatus.serverPort})`
                  : `未监听 (${hooksStatus.serverError || '端口冲突'})`
              }}
            </strong>
            <span v-if="hooksStatus.serverListening"> · 已收事件：{{ hooksStatus.receivedEvents ?? 0 }}</span>
          </div>
          <div
            v-if="hooksStatus.installed && hooksStatus.port !== config.port"
            style="margin-top: 6px; color: #fde68a;"
          >
            ⚠ 插件端口 ({{ hooksStatus.port }}) 与当前监听端口 ({{ config.port }}) 不一致，请点击「一键安装 / 更新插件」。
          </div>
        </div>
        <div class="actions">
          <button class="btn primary" @click="installHooks">一键安装 / 更新插件</button>
          <button class="btn" @click="refreshHooksStatus">刷新状态</button>
          <button class="btn danger" @click="uninstallHooks">卸载插件</button>
        </div>
      </section>

      <section v-if="activeTab === 'ai'" class="panel">
        <h2>AI 动态台词 (M2 预留)</h2>
        <p class="hint">
          当前 MVP（M1）默认启用本地 240 条精细台词池（零 API 开销、零延迟）。OpenAI 兼容接口（DeepSeek / OpenAI / Gemini / Ollama）与 safeStorage Key 加密将在 M2 开放。
        </p>
      </section>
    </main>
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  height: 100vh;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  background: #0f172a;
  color: #e2e8f0;
}
.sidebar {
  width: 196px;
  background: #1e293b;
  padding: 18px 12px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  border-right: 1px solid #334155;
}
.brand .title {
  font-size: 16px;
  font-weight: 700;
  color: #c4b5fd;
}
.brand .sub {
  font-size: 11px;
  color: #94a3b8;
  margin-top: 2px;
}
.tabs {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tabs button {
  text-align: left;
  padding: 9px 12px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #cbd5e1;
  cursor: pointer;
  font-size: 13px;
}
.tabs button.active {
  background: #6d28d9;
  color: #fff;
}
.notice {
  margin-top: auto;
  font-size: 12px;
  color: #86efac;
  padding: 6px 10px;
  background: rgba(22, 101, 52, 0.35);
  border-radius: 6px;
}
.content {
  flex: 1;
  padding: 24px 28px;
  overflow-y: auto;
}
.panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 440px;
}
.panel h2 {
  margin: 0 0 4px;
  font-size: 18px;
  color: #f8fafc;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}
.field input[type='text'],
.field input[type='number'],
.field select {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid #475569;
  background: #1e293b;
  color: #f8fafc;
}
.toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  cursor: pointer;
}
.card {
  padding: 12px;
  border-radius: 8px;
  background: #1e293b;
  border: 1px solid #334155;
  font-size: 12.5px;
  line-height: 1.6;
}
.mono {
  font-family: Consolas, monospace;
  font-size: 11px;
  color: #94a3b8;
  word-break: break-all;
}
.actions {
  display: flex;
  gap: 10px;
  margin-top: 6px;
}
.btn {
  padding: 8px 14px;
  border-radius: 8px;
  border: 1px solid #475569;
  background: #334155;
  color: #f8fafc;
  cursor: pointer;
  font-size: 13px;
}
.btn.primary {
  background: #7c3aed;
  border-color: #7c3aed;
}
.btn.danger {
  background: #991b1b;
  border-color: #b91c1c;
}
.hint {
  font-size: 13px;
  line-height: 1.7;
  color: #94a3b8;
}
</style>
