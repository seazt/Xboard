<script setup lang="ts">
import { t } from '../locale'
</script>

<template>
  <main class="subpage wrap">
    <h1>{{ t("使用文档", "Documentation") }}</h1>
    <p class="lead">{{ t("基于开源 Xboard 二次开发的增强分支，新增通信调试与 MQTT 工作台。当前主要发布 Windows 10/11 安装包，其它平台可按源码说明构建。", "An enhanced fork of open-source Xboard adding Comm and MQTT workspaces. Windows 10/11 packages are published first.") }}</p>
    <div class="doc-nav">
      <aside>
        <a href="#install">{{ t("安装", "Installation") }}</a>
        <a href="#connect">{{ t("新建连接", "New connections") }}</a>
        <a href="#comm">{{ t("通信调试与 Modbus", "Serial & Modbus") }}</a>
        <a href="#mqtt">MQTT</a>
        <a href="#database">{{ t("数据库工作台", "Database workspace") }}</a>
        <a href="#redis">Redis</a>
        <a href="#ssh">{{ t("SSH 与文件", "SSH and files") }}</a>
        <a href="#ai">{{ t("配置与使用 AI", "AI setup") }}</a>
        <a href="#settings">{{ t("外观与托盘", "Appearance and tray") }}</a>
        <a href="#cloud">{{ t("账号与同步", "Accounts and sync") }}</a>
        <a href="#opensource">{{ t("开源与许可证", "Open source & license") }}</a>
      </aside>
      <div class="card-list">
        <article id="install" class="card">
          <h2>{{ t("安装", "Installation") }}</h2>
          <p>{{ t("在首页点击「下载」，安装包来自本分支发布服务（注意与上游 xboard.com.cn 的 2.x 版本区分）。", "Download from this site’s release service — version numbers (1.3.x) are independent of upstream xboard.com.cn (2.x).") }}</p>
          <h3>{{ t("安装步骤", "Install the app") }}</h3>
          <ul>
            <li>{{ t("Windows 用户运行 NSIS 安装程序（-setup.exe）。因未配置商业签名证书，SmartScreen 可能提示未知发布者，可核对页面 SHA-256。", "Run the NSIS installer (-setup.exe). SmartScreen may warn since there is no commercial code-signing certificate.") }}</li>
            <li>{{ t("macOS 未发布预编译包时，可按仓库 README 的从源码构建说明自行打包。", "If no macOS package is listed, follow the build-from-source steps in the repository README.") }}</li>
            <li>{{ t("首次打开若提示「未验证开发者」，请在 Finder 中右键应用选择「打开」，确认后再启动。", "If macOS cannot verify the developer, check that the download is from a trusted source before opening it in Finder.") }}</li>
            <li>{{ t("也可到「系统设置 → 隐私与安全性」中允许本次打开。", "Review the app in System Settings → Privacy & Security.") }}</li>
          </ul>
          <p>{{ t("连接配置、查询历史和主题都保存在本机。卸载应用不会自动删除这些数据；换电脑请先登录账号并同步连接，或自行备份。", "Connections, query history and themes are stored locally. Back up your data before changing computers.") }}</p>
        </article>

        <article id="connect" class="card">
          <h2>{{ t("新建连接", "New connections") }}</h2>
          <p>{{ t("首页、数据库页或 SSH 页点击「新建」。第一步按类型选择，", "Select New on the home, database or SSH page. ") }}<strong>{{ t("上面是数据库", "Database connections appear at the top") }}</strong>，<strong>{{ t("下面是服务器", "Servers appear below") }}</strong>。</p>
          <h3>{{ t("数据库", "Databases") }}</h3>
          <ul>
            <li>{{ t("数据库工作区支持 MySQL、MariaDB、SQLite、PostgreSQL、SQL Server、Oracle 和 MongoDB（编辑、取消查询和导出能力因数据库驱动而异）。", "The database workspace supports MySQL, MariaDB, SQLite, PostgreSQL, SQL Server, Oracle and MongoDB (editing, cancel and export vary by driver).") }}</li>
            <li>{{ t("支持填写主机、端口、账号、默认库；SQLite 选择本地文件或新建库文件。", "Enter a host, port, username and default database. For SQLite, open or create a local file.") }}</li>
            <li>{{ t("也可用 URI，例如", "You can also paste a URI such as ") }} <code>mysql://root:pass@127.0.0.1:3306/db</code> {{ t("或", " or ") }} <code>redis://:pass@127.0.0.1:6379/0</code>。</li>
            <li>{{ t("连接列表支持自定义分组、置顶、环境色标签；任何界面按 Ctrl+K 可快速搜索并打开连接。", "Connections support custom groups, pinning and color tags. Press Ctrl+K anywhere to jump to a connection.") }}</li>
          </ul>
          <h3>{{ t("服务器与设备通道", "Servers & device channels") }}</h3>
          <ul>
            <li>{{ t("SSH：终端 + 远程文件；SSH 隧道：把远端端口映射到本机。", "SSH terminal + files and SSH port forwarding tunnels.") }}</li>
            <li>{{ t("MQTT：支持 mqtt://（TCP）与 ws/wss://（WebSocket）Broker 连接。", "MQTT: connect to mqtt:// (TCP) and ws/wss:// (WebSocket) brokers.") }}</li>
            <li>{{ t("通信调试：串口、TCP Client、TCP Server、UDP，以及 Modbus RTU / TCP 协议。", "Comm: serial, TCP Client, TCP Server, UDP, Modbus RTU and Modbus TCP.") }}</li>
            <li>{{ t("RDP / Telnet：保存连接后按类型打开。", "Save and open RDP and Telnet sessions by type.") }}</li>
          </ul>
          <p>{{ t("未登录时连接只存在本机。登录后可主动上传、拉取或双向同步，密码在客户端加密后同步。", "Guest connections stay local. Signed-in sync encrypts credentials on the client before uploading.") }}</p>
        </article>

        <article id="comm" class="card">
          <h2>{{ t("通信调试与 Modbus", "Serial, Network & Modbus debugging") }}</h2>
          <p>{{ t("在顶部「调试」菜单进入通信工作台，可新建串口、TCP Client、TCP Server 或 UDP 会话。", "Open the Comm workspace from the top Debug menu to create serial, TCP client/server or UDP sessions.") }}</p>
          <ul>
            <li>{{ t("协议选择：raw（原始透传）、Modbus RTU（自动补 CRC16）、Modbus TCP（自动封装 MBAP）。", "Protocols: raw, Modbus RTU (auto CRC16) and Modbus TCP (auto MBAP header).") }}</li>
            <li>{{ t("视图切换：HEX / HEX+ASCII / UTF-8 / GBK 文本视图；右下「解析与组包」提供寄存器值网格与 40001/30001 地址前缀。", "Hex, HEX+ASCII, UTF-8/GBK views plus live register value grid and 40001/30001 addressing.") }}</li>
            <li>{{ t("指令库支持保存常用报文与模拟 Modbus 异常帧；通信配置和指令库支持通过同步口令云同步。", "Save common commands and simulated Modbus exception frames; sync settings with a passphrase.") }}</li>
            <li>{{ t("请求应答自动配对统计真实 RTT 与超时；支持录制回放并导出/导入 JSONL 报文文件，便于复现现场故障。", "Automatic request/response RTT pairing, plus JSONL recording export/import for offline replay.") }}</li>
          </ul>
        </article>

        <article id="mqtt" class="card">
          <h2>{{ t("MQTT 工作台与 AI", "MQTT workspace & AI") }}</h2>
          <p>{{ t("支持多 Broker 标签页同时在线、主题树浏览、通配符订阅、QoS 与 Retain 标志展示。", "Multiple broker tabs, topic tree browsing, wildcard subscriptions and QoS/retain flags.") }}</p>
          <ul>
            <li>{{ t("单条消息「AI 解读」：自动采样最近 30 条消息（截断超长负载且不包含密码）作为上下文并自动发送给模型。", "Per-message AI insights: samples up to 30 recent messages (truncated, without passwords) and sends for analysis.") }}</li>
            <li>{{ t("AI 生成的发布内容只「填入发布框」，必须由你手动点击发送，AI 绝不自动发布。", "AI-generated payloads only fill the publish box — you press Send manually.") }}</li>
            <li>{{ t("AI 推荐的订阅过滤器以订阅建议块呈现，弹窗确认后调用订阅接口添加，重复订阅自动跳过。", "Suggested topic filters are added only after confirmation; duplicate subscriptions are skipped.") }}</li>
          </ul>
        </article>

        <article id="database" class="card">
          <h2>{{ t("数据库工作台", "Database workspace") }}</h2>
          <p>{{ t("打开「数据库」，单击连接即可连上。左侧树可展开库、表、视图和例程；双击表会在新标签里查数据。", "Select a connection, expand the schema tree and double-click a table to open rows in a new tab.") }}</p>
          <ul>
            <li>{{ t("SQL 编辑器支持执行、格式化；结果表可翻页、导出 CSV / Excel，右键复制行、生成 INSERT / UPDATE。", "Run or format SQL, page through results, export CSV or Excel and generate INSERT or UPDATE statements from rows.") }}</li>
            <li>{{ t("点列头可查看字段类型和注释；行号列为 #。", "Select a column header to inspect its type and comment. The # column contains row numbers.") }}</li>
            <li>{{ t("EXPLAIN 以表格 + JSON 展示执行计划。", "EXPLAIN shows plans in a table and as JSON.") }}</li>
            <li>{{ t("「查询记录」在独立标签中打开，每页 20 条，可回填或再跑。", "Query history shows 20 entries per page. Reopen or rerun any query.") }}</li>
            <li>{{ t("表设计页可改字段并复制建表 SQL。", "Edit fields and copy the CREATE TABLE statement in the designer.") }}</li>
            <li>{{ t("连接右键：打开 / 关闭、查看、编辑、复制地址、删除。", "Right-click connections to open, close, inspect, edit, copy the address or delete.") }}</li>
          </ul>
        </article>

        <article id="redis" class="card">
          <h2>Redis</h2>
          <p>{{ t("选择 Redis 连接后，可浏览库和 key、查看 TTL、改值、执行命令。AI 助手可结合当前库上下文生成 SCAN、TTL 等只读命令；写操作需要你确认后再执行。", "Browse keys, view TTLs, edit values and run Redis commands. The assistant can propose SCAN and TTL commands. Confirm writes before running them.") }}</p>
        </article>

        <article id="ssh" class="card">
          <h2>{{ t("SSH 与文件", "SSH and files") }}</h2>
          <p>{{ t("在「SSH」页连接主机。已连接时可在顶部切换「终端 / 文件 / AI」。", "Connect to a host in SSH and switch between two views.") }}</p>
          <h3>{{ t("终端", "Terminal") }}</h3>
          <p>{{ t("完整 PTY。复制用 ⌘C / Ctrl+C；按住 ⌘ 或 Ctrl 点击链接可跳转。", "Use a full PTY with platform keyboard shortcuts for copy and paste.") }}</p>
          <h3>{{ t("文件浏览器", "File browser") }}</h3>
          <p>{{ t("浏览远程目录，支持上传、下载、新建文件夹。对文件或文件夹右键：", "Browse remote directories, upload and download files and create folders.") }}</p>
          <ul>
            <li>{{ t("文件：下载、复制路径 / 名称、重命名、修改权限、删除。", "Right-click files to download, copy a path or name, rename or delete.") }}</li>
            <li>{{ t("文件夹：打开、下载整个目录、在此新建、上传到此目录、重命名、权限、删除（含子内容，需确认）。", "Right-click folders to open, download a directory or create items inside it.") }}</li>
            <li>{{ t("空白处：刷新、新建文件夹、上传、复制当前路径。", "Right-click an empty area to refresh, create folders or upload files.") }}</li>
          </ul>
          <p>{{ t("连接列表同样支持右键打开、关闭、查看和编辑。", "Right-click a connection to open, close, inspect or edit it.") }}</p>
        </article>

        <article id="ai" class="card">
          <h2>{{ t("配置与使用 AI", "AI setup") }}</h2>
          <p>{{ t("打开「设置 → AI 助手」，选择 DeepSeek、OpenAI、通义千问或自定义兼容 OpenAI Chat Completions 的服务，填写 Base URL、模型和 API Key，点「保存配置」。可用「测试连接」确认 Key 是否可用。", "Open Settings → AI Assistant, choose a provider and enter your API key.") }}</p>
          <ul>
            <li>{{ t("数据库、Redis、SSH 工作区以及首页都可以打开助手。", "Open the assistant from the database, Redis or SSH workspace.") }}</li>
            <li>{{ t("Ask 偏讲解；Agent 会自动跑只读 SQL 或巡检命令，再用真实结果回答。", "Use Ask for explanations and Agent for task assistance.") }}</li>
            <li>{{ t("写操作（INSERT / UPDATE / DELETE、危险 shell）不会自动执行，需你在卡片上点「执行」。", "Review writes such as INSERT or UPDATE and select Run to confirm.") }}</li>
            <li>{{ t("执行过程中可点暂停；界面会显示「已暂停」，不再等待后续结果。", "Select Pause to stop waiting for results.") }}</li>
            <li>{{ t("输入", "Type ") }} <code>@</code> {{ t("可引用当前库里的表名作为上下文。", " to reference a table from the current database.") }}</li>
          </ul>
          <p>{{ t("Key 保存在本机设置中。请使用自己的供应商额度，Xboard 不代为计费。", "API keys are saved locally. Usage is billed by your provider.") }}</p>
        </article>

        <article id="settings" class="card">
          <h2>{{ t("外观与托盘", "Appearance and tray") }}</h2>
          <ul>
            <li><strong>{{ t("主题模式", "Theme") }}</strong>{{ t("：浅色、暗色或跟随系统。", " — Light, dark or system.") }}</li>
            <li><strong>{{ t("主题配色", "Accent") }}</strong>{{ t("：按钮、开关和选中态的强调色，侧栏 Logo 会跟着变。", " — Choose a color for buttons, switches and selected items.") }}</li>
            <li><strong>{{ t("导航布局", "Navigation") }}</strong>{{ t("：侧边栏或顶部菜单。", " — Use a sidebar or top menu.") }}</li>
            <li><strong>{{ t("启用系统托盘", "System tray") }}</strong>{{ t("：在 macOS 菜单栏显示图标，开关立即生效。", " — Show a menu bar icon on macOS.") }}</li>
            <li><strong>{{ t("关闭时最小化到托盘", "Minimize to tray") }}</strong>{{ t("：点关闭会隐藏窗口，应用继续在后台；左键托盘或点程序坞可恢复，右键可退出。", " — Closing hides the window. Restore it from the tray or Dock, or right-click to quit.") }}</li>
            <li><strong>{{ t("开机自启动", "Launch at login") }}</strong>{{ t("：登录 macOS 后自动打开 Xboard（写入用户登录项）。", " — Start Xboard automatically when you sign in to macOS.") }}</li>
          </ul>
        </article>

        <article id="cloud" class="card">
          <h2>{{ t("账号与同步", "Accounts and sync") }}</h2>
          <p>{{ t("左下角头像可注册 / 登录。登录后连接可同步到云端，换电脑也能继续用。", "Use the profile menu to register or sign in and sync connections across devices.") }}</p>
          <ul>
            <li>{{ t("同步连接：本机与云端双向合并。", "Sync merges local and remote connections.") }}</li>
            <li>{{ t("上传：把本机连接推到云端。", "Upload sends local connections to the server.") }}</li>
            <li>{{ t("拉取：用云端覆盖/合并到本机。", "Download merges or replaces local data with the server copy.") }}</li>
            <li>{{ t("退出登录不会删除本机已有连接。", "Signing out keeps existing local connections.") }}</li>
          </ul>
        </article>

        <article id="opensource" class="card">
          <h2>{{ t("开源与许可证", "Open source & license") }}</h2>
          <p>{{ t("本分支基于程序员 Mars 及贡献者的开源 Xboard（github.com/mars-factory/Xboard）二次开发，由 seazt 独立维护，并非上游官方发行版。", "Derived from open-source Xboard (github.com/mars-factory/Xboard), independently maintained by seazt.") }}</p>
          <p>{{ t("项目采用 MIT + NO CLAUDE 许可证（MITNC-1.0），不是标准 MIT；再分发或修改发布时必须保留 LICENSE 与版权声明，并继续遵守 NO CLAUDE 条款。", "Licensed under MIT + NO CLAUDE (LicenseRef-MITNC-1.0), not standard MIT. Preserve LICENSE and copyright notices in redistributions.") }}</p>
        </article>

        <article id="feedback" class="card">
          <h2>{{ t("问题反馈", "Feedback") }}</h2>
          <p>{{ t("遇到问题或有功能建议？请告诉我们你的系统、客户端版本和复现步骤（本分支请附上版本号，如 v1.3.4，便于与上游区分）。", "Include your OS, fork version (e.g. v1.3.4) and steps to reproduce.") }}</p>
          <router-link to="/feedback">{{ t('提交反馈','Send feedback') }} →</router-link>
        </article>
      </div>
    </div>
  </main>
</template>
