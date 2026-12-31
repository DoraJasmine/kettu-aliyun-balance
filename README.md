# 阿里云百炼余额（Aliyun Bailian Balance）— Kettu 插件

在 Kettu 的 **用量 → 套餐配额** 页面中直接查看阿里云账号可用额度（与百炼平台共享）与代金券余额。无需任何中转服务，全部请求在 Kettu 插件沙箱内完成 `ACS3-HMAC-SHA256` 签名并直连阿里云费用中心 `https://business.aliyuncs.com/`。

---

## 显示效果与入口

插件不额外占用侧边栏位置，所有信息融入 Kettu 原生界面：

1. **用量 → 套餐配额（主展示区）**
   - 原生卡片展示每张有效代金券的消耗进度条（悬停可查看精确 `已用 / 面额`）以及完整 4 项余额：**可用额度**、**代金券余额**、**现金余额**、**信控额度**。
   - 支持随 Kettu 套餐配额页面右上角的刷新按钮即时同步。
2. **插件详情页（完整代金券台账）**
   - 点击卡片右上角的 **「管理 >」** 进入插件页，可查看每张有效代金券的编号、备注、剩余/面额、到期日期、适用范围，以及自动折叠的已过期/已作废历史券。
3. **搜索面板快捷刷新**
   - 在 Kettu 搜索框执行 **「刷新阿里云余额」** 即可随时手动触发刷新。

---

## 快速上手（约 2 分钟）

> ⚠️ **安全原则**：请勿使用阿里云主账号 AccessKey，务必使用**只读 RAM 子用户**。

### 第 1 步：创建最小只读权限策略（推荐）

1. 打开阿里云 [RAM 权限策略页](https://ram.console.aliyun.com/policies)（左侧菜单：**权限管理 → 权限策略**）。
2. 点击 **创建权限策略** → 切换到 **脚本编辑** → 粘贴以下策略并保存（例如命名为 `ReadOnlyBailianBalance`）：

```json
{
  "Version": "1",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "bss:DescribeAcccount",
        "bss:DescribeCoupons"
      ],
      "Resource": "*"
    }
  ]
}
```

> **提示**：
> - 注意 `bss:DescribeAcccount` 中有 **三个 `c`**，这是阿里云官方权限点拼写，请原样复制。
> - 如需更省事，也可以跳过此步，在第 3 步直接授予阿里云系统内置只读策略 **`AliyunBSSReadOnlyAccess`**（费用中心只读）。

### 第 2 步：创建 RAM 子用户并获取 AccessKey

1. 打开阿里云 [RAM 用户页](https://ram.console.aliyun.com/users)（左侧菜单：**身份管理 → 用户**）。
2. 点击 **创建用户**：
   - **登录名称**：例如 `kettu-balance-reader`
   - **访问方式**：**仅勾选「使用永久 AccessKey 访问」**（不要勾选控制台访问，更安全）。
3. 确认创建后，当场复制保存 **`AccessKey ID`**（通常以 `LTAI` 开头）与 **`AccessKey Secret`**。

### 第 3 步：为子用户授权

1. 在 [RAM 用户列表](https://ram.console.aliyun.com/users) 中找到刚创建的子用户，点击右侧 **添加权限**。
2. 搜索并勾选第 1 步创建的 `ReadOnlyBailianBalance`（或系统策略 `AliyunBSSReadOnlyAccess`），确认授权。

### 第 4 步：在 Kettu 中填写配置

1. 在 Kettu 中打开本插件的设置页，填入 **AccessKey ID** 与 **AccessKey Secret**。
2. 可按需调整 **账号显示名称**、**自动刷新间隔**（`5m` / `15m` / `60m`）以及是否显示代金券进度条与明细。
3. 保存后插件会自动拉取一次数据，切换到 **用量 → 套餐配额** 即可看到卡片。

---

## 常见问题（FAQ）

| 现象 / 错误码 | 原因与解决办法 |
|---|---|
| `NotAuthorized` / `NoPermission` | RAM 子用户缺少权限：请确认已绑定 `bss:DescribeAcccount`（三个 `c`）与 `bss:DescribeCoupons`，或直接绑定 `AliyunBSSReadOnlyAccess`。两个接口互不影响，缺哪项会单独提示。 |
| `InvalidAccessKeyId.NotFound` / `SignatureDoesNotMatch` | AccessKey ID 或 Secret 填写有误（注意是否多复制了空格或换行）。 |
| `AuthSiteFail` | 账号站点与 Endpoint 不匹配：当前仅支持中国站 `business.aliyuncs.com`。 |
| 为什么看不到百炼各模型的「免费 Token 额度」？ | 阿里云费用中心 BssOpenApi 仅提供账号级资金余额与代金券余额，不提供百炼各模型赠送的免费 Token 余额接口。 |
| 为什么「可用额度」里不包含代金券余额？ | 阿里云账号可用额度与代金券属于两套独立账本，本插件分开展示，避免误判现金欠费风险（账号欠费时百炼调用会受限）。 |
| 修改配置或更新插件后卡片未立刻变化？ | 点击 **用量 → 套餐配额** 页面右上角的刷新图标，或在搜索面板运行「刷新阿里云余额」。 |

---

## 权限与隐私声明

- **申请权限**：
  - `network:business.aliyuncs.com`（Normal）：仅允许通过 HTTPS 访问阿里云费用中心官方域名，无法访问任何其他公网或本机地址。
  - `background`（Caution）：按你设定的间隔后台定时刷新余额。
- **数据流向**：仅向 `https://business.aliyuncs.com/` 发送只读 `QueryAccountBalance` 与 `QueryCashCoupons` 签名请求（含 AccessKey ID、签名、时间戳、随机 nonce 与空请求体），返回结果仅缓存于本机插件存储。
- **密钥安全**：AccessKey Secret 使用 Kettu `secret` 设置项加密存于**本机钥匙串**，不写入插件存储、不打印进日志、不经过任何第三方服务器。

---

## 本地开发与验证

```bash
npm run check
npm run build
npm test
```

## License

[MIT](./LICENSE)
