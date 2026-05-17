# AI Travel Assistant MVP 技术方案

## 1. 目标

在较短时间内做出一个 AI 旅行助手的最小闭环 Demo。

这个 Demo 只需要证明三件事：

1. 用户可以通过自然语言或简单表单输入旅行需求。
2. 系统可以生成结构化的多日行程。
3. 用户可以继续通过对话修改当前行程，而不是每次都从头生成。

这一版会刻意收敛范围：

- 不做预订流程
- 不接入真实酒店或机票供应链
- 不做用户登录
- v1 不引入数据库
- 不做复杂的多 Agent 编排

## 2. 产品范围

### MVP 包含内容

1. 旅行需求输入
2. 初版行程生成
3. 后续对话式修改
4. 预算汇总
5. 浏览器本地持久化
6. 复制或导出为 Markdown

### MVP 不包含内容

1. 实时预订
2. 支付
3. 地图路线规划
4. 多人协作
5. 完整的云端历史记录
6. 完整的旅行知识库或 RAG 系统

## 3. 核心用户流程

1. 用户输入目的地、日期、预算、旅行风格和限制条件。
2. 前端调用规划 API。
3. 后端请求 DeepSeek 生成结构化行程 JSON。
4. 前端按天将结果渲染为卡片。
5. 用户继续发送补充指令，例如“预算再低一点”“节奏慢一些”或“加一个夜市”。
6. 前端将当前行程和新指令一起发送给修改 API。
7. 后端请求 DeepSeek 在保留未修改部分的前提下更新当前行程。
8. 前端更新行程，并将最新版本存入 localStorage。

## 4. 技术选型

### 前端

- Next.js App Router
- TypeScript
- Tailwind CSS
- shadcn/ui，用于快速搭建组件

### 后端

- Next.js Route Handlers
- Node.js 运行时
- v1 不拆独立后端服务

### AI 层

- DeepSeek 官方 API
- 通过 OpenAI 兼容 SDK 接入
- 默认模型：`deepseek-chat`

### 校验与工具

- Zod，用于响应结构校验
- localStorage，用于本地持久化
- uuid，用于本地 trip id 生成

### 为什么这样选

1. 单仓库、单运行时可以显著压缩 Demo 交付时间。
2. 两个核心 API 用 Route Handlers 就足够了。
3. 不引入数据库可以减少部署和调试成本。
4. DeepSeek 封装在单一适配层后，后续切模型的成本很低。

## 5. 架构

```mermaid
flowchart LR
    A[用户输入] --> B[Next.js 界面]
    B --> C[/api/plan]
    B --> D[/api/revise]
    C --> E[DeepSeek 适配层]
    D --> E
    E --> F[Prompt 构建器 + Zod 校验]
    F --> E
    B --> G[localStorage]
```

### 设计原则

MVP 采用单应用全栈模式。

- 浏览器负责临时状态。
- 服务端负责模型调用和结果校验。
- 模型只返回结构化数据，不直接返回大段自由文本。

## 6. 页面结构

单页应用就足够支撑这个 Demo。

### 左侧区域

1. 旅行需求输入表单
2. 后续对话输入框
3. 推荐提示词

### 右侧区域

1. 行程摘要
2. 每日行程卡片
3. 预算拆分
4. 假设说明和提示
5. 导出按钮

## 7. 推荐文件结构

```text
app/
  page.tsx
  api/
    plan/route.ts
    revise/route.ts
components/
  trip-intake-form.tsx
  chat-panel.tsx
  itinerary-board.tsx
  day-card.tsx
  budget-summary.tsx
lib/
  ai/
    deepseek.ts
    prompts.ts
    schema.ts
    planner.ts
  storage/
    trip-draft.ts
  utils/
    dates.ts
    export.ts
types/
  trip.ts
```

## 8. 领域模型

### TripRequest

```ts
export type TripRequest = {
  origin?: string;
  destination: string;
  startDate: string;
  endDate: string;
  budgetCny?: number;
  travelers: {
    adults: number;
    children: number;
  };
  styles: string[];
  pace: "relaxed" | "balanced" | "packed";
  mustInclude: string[];
  avoid: string[];
  notes?: string;
};
```

### Itinerary

```ts
export type Itinerary = {
  version: number;
  title: string;
  tripSummary: {
    destination: string;
    totalDays: number;
    travelStyle: string[];
    pace: string;
  };
  dailyPlans: DayPlan[];
  budget: {
    totalEstimate: string;
    accommodation: string;
    transport: string;
    food: string;
    tickets: string;
    miscellaneous: string;
  };
  tips: string[];
  assumptions: string[];
};

export type DayPlan = {
  day: number;
  date: string;
  theme: string;
  morning: string[];
  afternoon: string[];
  evening: string[];
  meals: string[];
  transport: string[];
  estimatedCost: string;
};
```

### RevisionRequest

```ts
export type RevisionRequest = {
  currentItinerary: Itinerary;
  userInstruction: string;
  history: {
    role: "user" | "assistant";
    content: string;
  }[];
};
```

## 9. API 设计

### POST /api/plan

用途：生成初版行程。

请求示例：

```json
{
  "tripRequest": {
    "destination": "东京",
    "startDate": "2026-07-10",
    "endDate": "2026-07-14",
    "budgetCny": 8000,
    "travelers": { "adults": 2, "children": 0 },
    "styles": ["美食", "购物", "citywalk"],
    "pace": "balanced",
    "mustInclude": ["迪士尼海洋"],
    "avoid": ["红眼航班"],
    "notes": "第一次去东京"
  }
}
```

响应示例：

```json
{
  "tripId": "uuid",
  "itinerary": {}
}
```

### POST /api/revise

用途：基于用户的新指令更新当前行程。

请求示例：

```json
{
  "tripId": "uuid",
  "userInstruction": "把预算降到 6000，并且让节奏更慢一点",
  "currentItinerary": {}
}
```

响应示例：

```json
{
  "tripId": "uuid",
  "itinerary": {}
}
```

## 10. DeepSeek 接入设计

### 环境变量

```env
DEEPSEEK_API_KEY=
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
NEXT_PUBLIC_APP_NAME=AI Travel Assistant
```

### 适配层实现策略

使用 OpenAI 兼容客户端，并把供应商细节封装在单个文件中。

示例设计：

```ts
import OpenAI from "openai";

export const deepseek = new OpenAI({
  apiKey: process.env.DEEPSEEK_API_KEY,
  baseURL: process.env.DEEPSEEK_BASE_URL,
});
```

### 模型选择

MVP 默认使用 `deepseek-chat`。

原因如下：

1. 现场演示时响应更快。
2. 更容易保持交互流畅。
3. 足够满足结构化行程生成需求。

如果后续需要更强的复杂推理能力，例如跨国多城市行程规划，可以通过环境变量切换到 `deepseek-reasoner`，而不需要调整业务代码。

## 11. Prompt 策略

不要让模型自由输出纯文本，要强制它返回结构化结果。

### System Prompt 职责

1. 扮演旅行规划师。
2. 优先生成现实可行的安排。
3. 避免同一天出现不合理的跨城安排。
4. 使用大致价格区间，而不是伪造精确价格。
5. 始终只输出合法 JSON。
6. 如果某些字段存在不确定性，将其写入 `assumptions`。

### 规划 Prompt 输入

规划 Prompt 应包含：

1. 用户旅行请求
2. 明确的 JSON Schema 要求
3. 输出语言要求
4. 对节奏和可行性的约束

### 修改 Prompt 输入

修改 Prompt 应包含：

1. 当前行程 JSON
2. 用户新的补充指令
3. 尽量保留未变更有效内容的规则
4. 自动递增版本号的规则

### 校验策略

1. 接收模型输出
2. 解析 JSON
3. 使用 Zod 校验
4. 如果解析失败，自动重试一次修复
5. 如果修复后仍失败，则返回前端一个可控的错误信息

## 12. 前端交互设计

### 输入表单字段

1. 目的地
2. 日期范围
3. 预算
4. 出行人数
5. 旅行风格标签
6. 节奏选择器
7. 必去项
8. 规避项
9. 自由备注

### 推荐后续提示词

1. 行程再轻松一点
2. 预算下调 20%
3. 增加本地美食推荐
4. 把其中一天改成购物
5. 调整得更适合亲子出行

### 客户端状态

在 localStorage 中保存以下内容：

1. 当前旅行请求
2. 当前行程
3. 对话历史
4. 最后更新时间

原因：

对于单用户 Demo，这已经足够，同时也能避免后端持久化复杂度。

## 13. 错误处理

### 服务端

1. 缺少 API Key 时返回环境配置错误。
2. DeepSeek 超时返回可重试错误。
3. 非法 JSON 输出时自动进行一次修复重试。
4. 校验失败时返回用户可理解的安全错误信息。

### 客户端

1. 生成过程中展示加载状态。
2. 使用带重试按钮的行内错误提示。
3. 修改失败时保留上一版有效行程。
4. 请求未完成时阻止重复提交。

## 14. 导出策略

MVP 第一版不要先做 PDF 生成功能。

采用更简单的导出路径：

1. 将行程 JSON 转为 Markdown
2. 允许用户直接复制
3. 可选的下一步方案是通过浏览器打印为 PDF

这样既能满足导出需求，也不会引入 PDF 渲染复杂度。

## 15. 非功能目标

1. 正常网络条件下，首版行程生成控制在 10 秒以内。
2. 行程修改控制在 8 秒以内。
3. 本地演示环境下首屏加载控制在 3 秒以内。
4. 除 DeepSeek API 外，不引入必须依赖的外部服务。

## 16. 交付阶段

### 第一阶段：1 到 2 天

目标：完成最小闭环。

1. 初始化 Next.js 项目
2. 完成单页布局
3. 实现 `/api/plan`
4. 实现 `/api/revise`
5. 加入 Zod 校验
6. 渲染行程卡片
7. 加入 localStorage 持久化

### 第二阶段：0.5 到 1 天

目标：提升 Demo 稳定性和展示效果。

1. 增加加载和错误状态
2. 增加导出 Markdown
3. 增加示例提示词
4. 优化排版和间距
5. 准备一套固定演示脚本

### 第三阶段：可选增强

1. 通过轻量级 API 增加天气摘要
2. 为每个地点增加地图链接
3. 使用 Supabase 增加云端持久化
4. 增加可分享的行程 URL

## 17. Demo 演示脚本建议

建议使用一个易理解、易验证的固定场景。

例如：

1. 输入：“暑假去东京 5 天，2 个人，预算 8000，想吃、逛、轻松一点，必须去迪士尼海洋。”
2. 生成第一版行程。
3. 继续输入：“把预算降到 6000，并且最后一天改成购物。”
4. 展示更新后的行程和预算汇总。
5. 将最终结果导出为 Markdown。

这一套就足以完整展示闭环。

## 18. 最终建议

对于这个 Demo，最合适的技术方向是：

1. 只使用 Next.js 作为应用框架。
2. 通过服务端适配层接入 DeepSeek。
3. 第一版避免数据库和复杂外部旅行 API。
4. 强制模型返回结构化 JSON。
5. 把主要产品价值放在“修改质量”上，而不是“功能数量”上。

关键不在于把助手做得无所不能，而在于让它生成和修改行程时表现得稳定、快速、可控。