# 公网部署指南

ExamBoost 是纯 Python 标准库后端，任何能跑 Python 3.8+ 的常驻机器都能部署。
两种已验证的部署形态：

## 形态 A：Render 免费层（推荐，7×24 在线）

仓库根目录已带 `render.yaml`（Blueprint），步骤：

1. render.com 注册 → New + → Blueprint → 连接本仓库；
2. 环境变量（Dashboard 里填，或部署后补）：
   - `EB_SUPABASE_URL`：Supabase 项目地址（如 `https://xxxx.supabase.co`）
   - `EB_SUPABASE_KEY`：该项目的 publishable/anon key
3. 部署完成后在 Render 给的域名或自绑域名访问。

配置了两个环境变量后，学习数据自动双写 Supabase 表 `eb_device_data`
（建表 SQL 见下），平台重启/重部署不丢数据。不配置也能跑，数据只存本机磁盘。

```sql
create table if not exists eb_device_data (
  device_id text not null,
  name text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (device_id, name)
);
alter table eb_device_data enable row level security;
-- device_id 是前端随机生成的 36+ 位标识，充当持有即凭证的密钥
create policy "anon read" on eb_device_data for select to anon using (true);
create policy "anon write" on eb_device_data for insert to anon with check (char_length(device_id) >= 16);
create policy "anon update" on eb_device_data for update to anon using (true) with check (char_length(device_id) >= 16);
```

## 形态 B：自有机器 + Cloudflare 命名隧道

适合家里有常开电脑/软路由的情况：

```bash
cd app && python3 server.py --port 3000 --data-dir ~/examboost-data &
cloudflared tunnel run --token <隧道令牌>
```

隧道在 Cloudflare Zero Trust → Tunnels 创建，公网域名（Public Hostname）
指向 `http://localhost:3000`，DNS 会自动生成 CNAME 到 `<隧道ID>.cfargotunnel.com`。

## 多用户说明（重要）

公网部署时每个浏览器会自动生成设备标识（localStorage `eb_device`），
所有 API 请求带 `X-EB-Device` 头，服务端按设备把错题本/画像/试卷等
数据分开存在 `data/devices/<id>/` 下，互不可见。
不带头的请求（本机单人使用）仍走 `data/` 根目录，行为与单机版一致。

嵌入其他网站：`<iframe src="https://你的部署地址/">` 即可，
服务端未设 X-Frame-Options，CORS 已放开；
前端可用 `<script src="/static/app.js" data-api-base="https://你的后端">` 分离部署。
