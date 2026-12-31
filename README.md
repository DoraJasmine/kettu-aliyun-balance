# 阿里云百炼余额（Aliyun Bailian Balance）— Kettu 插件

在 Kettu 中直接查看阿里云账号可用额度（与百炼平台共享）与代金券余额，无需中转服务，全部请求在 Kettu 插件沙箱内完成 `ACS3-HMAC-SHA256` 签名并直连阿里云费用中心 `business.aliyuncs.com`。

## 功能特性

- **用量 → 套餐配额（`quotaSource`）**：以 Kettu 原生卡片展示「可用额度」与「代金券余额」，随原生刷新联动。
- **侧边栏「阿里云余额」（`sidebar.page`）**：原生声明式界面，展示可用额度、代金券余额合计、现金余额、信控额度、有效代金券明细表，以及折叠的已过期/已作废代金券列表。
- **用量页底部卡片（`usage.card`）**：速览可用额度与代金券余额，一键查看明细。
- **后台自动刷新**：支持 `5m` / `15m` / `60m` 定时刷新，并在搜索面板提供「刷新阿里云余额」动作。
- **双语与容错**：内置简体中文 / 英文界面；两个接口局部失败互不影响，自动将常见阿里云错误码翻译为可读提示。

## 权限与安全说明

- 仅申请两个权限：`network:business.aliyuncs.com`（普通，仅限 HTTPS 公网）与 `background`（后台定时刷新）。
- AccessKey Secret 使用 Kettu `secret` 设置项加密存储在**本机钥匙串**，不写入日志、不写入插件存储、不经过任何第三方服务。
- 仅向 `https://business.aliyuncs.com/` 发送只读 `QueryAccountBalance` 与 `QueryCashCoupons` 签名请求。

## 安装与配置

### 1. 安装插件

在 Kettu 中从 GitHub 地址 `https://github.com/DoraJasmine/kettu-aliyun-balance` 或克隆到本地目录安装插件。

### 2. 创建最小只读 RAM 子用户

请勿使用主账号 AccessKey。在阿里云 [RAM 控制台](https://ram.console.aliyun.com/users) 新建子用户（仅勾选「使用永久 AccessKey 访问」），并授予以下最小只读自定义策略（注意 `DescribeAcccount` 为三个 `c`，系阿里云官方拼写）：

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

> 也可直接使用阿里云系统只读策略 `AliyunBSSReadOnlyAccess`。

### 3. 在 Kettu 中填入凭据

打开本插件的设置页，填入子用户的 **AccessKey ID** 与 **AccessKey Secret**，保存后即可自动刷新。

> 注：账号余额与代金券为阿里云账号级数据（与百炼控制台「费用概览」一致）；各模型的免费 Token 赠送额度不在 BssOpenApi 查询范围内。

## 目录结构

```text
├── plugin.json          # Kettu 插件清单（权限、设置、quotaSource、视图与槽位）
├── sh.kettu/
│   ├── icon.svg         # 侧栏单色矢量图标
│   └── main.js          # 非压缩可读构建产物（esbuild 打包）
├── src/
│   ├── signer.ts        # 阿里云 V3（ACS3-HMAC-SHA256）纯函数签名实现
│   ├── bss-client.ts    # QueryAccountBalance & QueryCashCoupons 客户端与解析
│   ├── views.ts         # 原生声明式页面、Usage 卡片与 quotaSource 构造
│   └── index.ts         # 插件生命周期与事件入口
├── scripts/build.mjs    # 构建脚本
└── test/plugin.test.mjs # 官方签名测试向量与 Kettu 沙箱单元测试
```

## 本地开发与验证

```bash
npm run check
npm run build
npm test
```

## License

[MIT](./LICENSE)
