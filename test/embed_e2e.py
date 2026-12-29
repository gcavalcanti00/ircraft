#!/usr/bin/env python3
"""Verifica tema DevTopia, modo embutido, fundo dinâmico e ponte postMessage.

A página hospedeira (test/embed_host.html) é servida localmente e carrega o
IRCraft em um iframe cross-origin, com os parâmetros de URL. O teste abre o
Chromium headless, conversa com o iframe por postMessage (hello/ready,
connect-server, open-channel, disconnect), recebe eventos de mensagem nova e
confere o DOM e as opacidades dentro do iframe. Também testa o modo normal
(sem embed) e rejeições de segurança.

Uso:
  python3 test/embed_e2e.py [--site URL]
Padrão: https://gcavalcanti00.github.io/ircraft/
"""
import argparse
import functools
import http.server
import json
import secrets
import threading
import time
from pathlib import Path
from urllib.parse import quote, urlencode

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
TEST_DIR = ROOT / "test"
RESULTS = ROOT / "test" / "results"
RESULTS.mkdir(parents=True, exist_ok=True)
LOG_PATH = RESULTS / "embed-check.log"
REPORT_PATH = RESULTS / "embed-report.json"
DEFAULT_SITE = "https://gcavalcanti00.github.io/ircraft/"
RUN = secrets.token_hex(3)
LOG = []
REPORT = {"run": RUN, "site": None, "checks": [], "screenshots": [], "errors": []}


def log(msg):
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    LOG.append(line)
    print(line, flush=True)


def check(name, condition, detail=""):
    if not condition:
        raise AssertionError(f"{name}{': ' + detail if detail else ''}")
    REPORT["checks"].append(name)
    log(f"OK {name}")


def save_outputs():
    LOG_PATH.write_text("\n".join(LOG) + "\n", encoding="utf-8")
    REPORT_PATH.write_text(json.dumps(REPORT, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def start_host_server():
    handler = functools.partial(QuietHandler, directory=str(TEST_DIR))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{port}/embed_host.html"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def site_base(url):
    return url.rstrip("/") + "/"


def iframe_frame(page, site_url):
    base = site_base(site_url)
    for frame in page.frames:
        if frame.url.startswith(base):
            return frame
    raise AssertionError(f"iframe do IRCraft não encontrado (frames: {[f.url for f in page.frames]})")


def wait_ready(page, timeout=30000):
    page.wait_for_function("() => window.__hostState && window.__hostState.ready", timeout=timeout)
    return page.evaluate("() => window.__hostState.readyPayload")


def wait_event(page, condition, arg=None, timeout=30000):
    page.wait_for_function(
        "(arg) => window.__ircraftEvents.some((e) => (" + condition + "))",
        arg=arg,
        timeout=timeout,
    )


def host_page(browser, host_base, site_url, extra=None, viewport=None):
    query = {"site": site_url}
    if extra:
        query.update({k: str(v) for k, v in extra.items() if v is not None})
    url = f"{host_base}?{urlencode(query)}"
    ctx = browser.new_context(viewport=viewport or {"width": 1440, "height": 900}, locale="pt-BR")
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(url, wait_until="domcontentloaded", timeout=45000)
    return ctx, page, errors


def shot(page, name, element=None):
    path = RESULTS / name
    if element:
        page.locator(element).screenshot(path=str(path))
    else:
        page.screenshot(path=str(path))
    REPORT["screenshots"].append(name)
    log(f"OK captura {name}")


def frame_metrics(frame):
    return frame.evaluate(
        """() => {
          const cs = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el) : null; };
          const bd = document.querySelector('#chat-backdrop');
          const msg = document.querySelector('#messages');
          const ws = document.querySelector('.workspace');
          const wb = document.querySelector('.workspace-body');
          const card = document.querySelector('.connect-card');
          const cr = card ? card.getBoundingClientRect() : null;
          return {
            theme: document.documentElement.dataset.theme,
            embed: document.documentElement.dataset.embed || null,
            bg: document.documentElement.dataset.bg || null,
            hasBg: document.documentElement.classList.contains('has-bg'),
            bodyMargin: getComputedStyle(document.body).margin,
            bodyPadding: getComputedStyle(document.body).padding,
            topbarDisplay: cs('.topbar')?.display || null,
            heroDisplay: cs('.hero')?.display || null,
            connectTopDisplay: cs('.connect-top')?.display || null,
            connectFooterDisplay: cs('.connect-footer')?.display || null,
            connectCard: cr ? { w: Math.round(cr.width), h: Math.round(cr.height), vw: innerWidth, vh: innerHeight } : null,
            workspace: ws ? { h: Math.round(ws.getBoundingClientRect().height), vh: innerHeight } : null,
            workspaceBodyMargin: cs('.workspace-body')?.margin || null,
            embedControlsHidden: document.querySelector('#embed-controls')?.hidden ?? null,
            embedBtnNickDisplay: cs('#embed-btn-nick')?.display || null,
            backdrop: bd ? {
              hidden: bd.hidden,
              cls: bd.className,
              opacity: Number(getComputedStyle(bd).opacity),
              children: bd.children.length,
              w: bd.clientWidth,
              h: bd.clientHeight,
            } : null,
            msgBg: msg ? getComputedStyle(msg).backgroundColor : null,
            chatVeil: getComputedStyle(document.documentElement).getPropertyValue('--chat-veil-alpha').trim(),
            bgLayerOpacity: getComputedStyle(document.documentElement).getPropertyValue('--bg-layer-opacity').trim(),
            logo: document.querySelector('img.brand-mark')?.getAttribute('src') || null,
            buffer: document.querySelector('#buffer-title')?.textContent || null,
          };
        }"""
    )


def rgba_alpha(css_color):
    if not css_color or not css_color.startswith("rgba("):
        return None
    return float(css_color.rstrip(")").split(",")[-1].strip())


def connect_host(page, nick, channel="", ws_url="wss://testnet.ergo.chat/webirc", timeout=45000):
    page.evaluate(
        "(opts) => window.hostBridge.connectServer(opts)",
        {"wsUrl": ws_url, "nick": nick, "channel": channel},
    )
    wait_event(page, "e.type === 'ircraft:ack' && e.action === 'ircraft:connect-server'", timeout=15000)
    wait_event(page, "e.type === 'ircraft:state' && e.state && e.state.connected", timeout=timeout)
    if channel:
        page.wait_for_function(
            "(ch) => window.__ircraftEvents.some((e) => e.type === 'ircraft:state' && e.state && e.state.activeBuffer && e.state.activeBuffer.name.toLowerCase() === ch.toLowerCase() && e.state.activeBuffer.joined)",
            arg=channel,
            timeout=30000,
        )


def send_in_iframe(frame, text):
    frame.locator("#composer-input").fill(text)
    frame.locator("#composer-input").press("Enter")
    frame.wait_for_function(
        "(text) => document.querySelector('#messages')?.innerText.includes(text)",
        arg=text,
        timeout=15000,
    )


def open_normal_client(browser, site_url, nick, channel):
    ctx = browser.new_context(viewport={"width": 1180, "height": 780}, locale="pt-BR")
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(site_base(site_url), wait_until="domcontentloaded", timeout=45000)
    page.wait_for_selector("#connect-form", state="visible", timeout=30000)
    page.fill("#connect-ws", "wss://testnet.ergo.chat/webirc")
    page.fill("#connect-nick", nick)
    page.fill("#connect-channel", channel)
    page.click("#connect-submit")
    page.wait_for_selector("#workspace:not([hidden])", timeout=45000)
    page.wait_for_function("() => document.querySelector('#conn-status-label')?.textContent.includes('Connected')", timeout=45000)
    page.wait_for_function(
        "(ch) => document.querySelector('#buffer-title')?.textContent.toLowerCase() === ch.toLowerCase()",
        arg=channel,
        timeout=30000,
    )
    page.wait_for_timeout(800)
    return ctx, page, errors


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--site", default=DEFAULT_SITE)
    args = parser.parse_args()
    site_url = site_base(args.site)
    REPORT["site"] = site_url
    log(f"== Verificando embed/tema/fundo/ponte contra {site_url} ==")
    server, host_base = start_host_server()
    all_errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path="/usr/bin/chromium",
                headless=True,
                args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
            )
            try:
                # ------------------------------------------------------------
                # 1. Hospedeiro + iframe embed, tema DevTopia, fundo stars
                # ------------------------------------------------------------
                host_nick = f"irH{RUN}"
                other_nick = f"irO{RUN}"
                channel = f"#ircraft-embed-{RUN}"
                ctx, page, errors = host_page(
                    browser,
                    host_base,
                    site_url,
                    {
                        "theme": "devtopia",
                        "bg": "stars",
                        "bgOpacity": "0.8",
                        "chatOpacity": "0.35",
                        "nick": host_nick,
                        "channel": channel,
                    },
                )
                ready = wait_ready(page)
                check("handshake: host recebeu aircraft:ready", ready["type"] == "ircraft:ready" and ready["protocol"] == 1)
                check("pronto: versão 2.1.0 e tema devtopia", ready["version"] == "2.1.0" and ready["theme"] == "devtopia", json.dumps(ready, ensure_ascii=False))
                check("pronto: capacidades anunciadas", set(ready["capabilities"]) == {"open-channel", "connect-server", "disconnect"})
                check("pronto: estado inicial desconectado", ready["state"]["status"] == "disconnected" and ready["state"]["embedded"] is True)
                bg_state = ready["state"]["background"]
                check("pronto: fundo stars e opacidades no estado", bg_state and bg_state["type"] == "stars" and abs(bg_state["opacity"] - 0.8) < 1e-6 and abs(bg_state["chatOpacity"] - 0.35) < 1e-6, json.dumps(bg_state))
                frame = iframe_frame(page, site_url)
                m = frame_metrics(frame)
                check("embed: html data-theme=devtopia e data-embed=1", m["theme"] == "devtopia" and m["embed"] == "1")
                check("embed: sem margens no body", m["bodyMargin"] == "0px" and m["bodyPadding"] == "0px")
                check("embed: topbar, hero, connect-top e connect-footer ocultos", m["topbarDisplay"] == "none" and m["heroDisplay"] == "none" and m["connectTopDisplay"] == "none" and m["connectFooterDisplay"] == "none", json.dumps(m))
                cc = m["connectCard"]
                check("embed: tela de conexão preenche o iframe (sem margens)", cc and abs(cc["w"] - cc["vw"]) <= 1 and abs(cc["h"] - cc["vh"]) <= 1, json.dumps(cc))
                check("embed: backdrop stars ativo com canvas e opacidade 0.8", m["hasBg"] and m["bg"] == "stars" and m["backdrop"] and not m["backdrop"]["hidden"] and m["backdrop"]["children"] == 1 and abs(m["backdrop"]["opacity"] - 0.8) < 0.01, json.dumps(m["backdrop"]))
                shot(page, "embed-host-connect.png")
                shot(page, "embed-embed-connect.png", "#ircraft-frame")

                # Conecta primeiro sem canal; depois abre o canal pela ponte.
                connect_host(page, host_nick, channel="")
                page.evaluate("(ch) => window.hostBridge.openChannel(ch)", channel)
                wait_event(page, "e.type === 'ircraft:ack' && e.action === 'ircraft:open-channel' && e.ok === true")
                page.wait_for_function(
                    "(ch) => window.__ircraftEvents.some((e) => e.type === 'ircraft:state' && e.state && e.state.activeBuffer && e.state.activeBuffer.name.toLowerCase() === ch.toLowerCase() && e.state.activeBuffer.joined)",
                    arg=channel,
                    timeout=30000,
                )
                state = page.evaluate("() => window.__hostState.readyPayload.state")
                check("connect-server: conectado ao Ergo Testnet", state["connected"] and state["status"] == "connected" and state["nick"] == host_nick, json.dumps(state))
                check("open-channel: canal ativo e joined", state["activeBuffer"] and state["activeBuffer"]["name"].lower() == channel.lower() and state["activeBuffer"]["joined"], json.dumps(state["activeBuffer"]))
                frame = iframe_frame(page, site_url)
                m = frame_metrics(frame)
                check("embed: workspace ocupa o iframe e sem margens", m["workspace"] and abs(m["workspace"]["h"] - m["workspace"]["vh"]) <= 1 and m["workspaceBodyMargin"] == "0px", json.dumps(m["workspace"]))
                check("embed: controles de embed visíveis na sidebar", m["embedControlsHidden"] is False and m["embedBtnNickDisplay"] != "none", json.dumps({"hidden": m["embedControlsHidden"], "btn": m["embedBtnNickDisplay"]}))
                check("fundo: véu das mensagens com alpha 0.35 e camada 0.8", abs(rgba_alpha(m["msgBg"]) - 0.35) < 0.01 and m["chatVeil"] == "0.35" and m["bgLayerOpacity"] == "0.8", json.dumps({"msgBg": m["msgBg"], "veil": m["chatVeil"], "layer": m["bgLayerOpacity"]}))
                canvas_before = frame.evaluate("() => document.querySelector('#chat-backdrop canvas')?.toDataURL() || ''")
                page.wait_for_timeout(700)
                canvas_after = frame.evaluate("() => document.querySelector('#chat-backdrop canvas')?.toDataURL() || ''")
                check("fundo stars: cena animada em canvas muda entre quadros", bool(canvas_before) and canvas_before != canvas_after, f"len={len(canvas_before)}")

                # Segundo cliente real (outro navegador) entra e manda mensagem.
                ctx2, page2, errors2 = open_normal_client(browser, site_url, other_nick, channel)
                message = f"mensagem nova recebida pela ponte {RUN}"
                page2.fill("#composer-input", message)
                page2.press("#composer-input", "Enter")
                wait_event(
                    page,
                    "e.type === 'ircraft:message' && e.message && e.message.text === arg",
                    arg=message,
                    timeout=20000,
                )
                ev = page.evaluate(
                    "(msg) => window.__ircraftEvents.find((e) => e.type === 'ircraft:message' && e.message && e.message.text === msg)",
                    message,
                )
                check("evento aircraft:message recebido do segundo cliente", ev["message"]["nick"] == other_nick and ev["message"]["kind"] == "chat" and ev["buffer"]["name"].lower() == channel.lower(), json.dumps(ev, ensure_ascii=False))
                check("evento aircraft:message traz estado atual", ev["state"]["connected"] is True and ev["state"]["activeBuffer"]["name"].lower() == channel.lower())
                frame = iframe_frame(page, site_url)
                frame.wait_for_function(
                    "(msg) => document.querySelector('#messages')?.innerText.includes(msg)",
                    arg=message,
                    timeout=15000,
                )
                page.wait_for_timeout(600)
                log_text = page.inner_text("#event-log")
                check("hospedeiro registra a mensagem no log", message in log_text)
                shot(page, "embed-host-message.png")
                shot(page, "embed-stars.png", "#ircraft-frame")
                ctx2.close()
                all_errors.extend(errors2)

                # Segurança da ponte: protocolo errado e canal inválido.
                page.evaluate(
                    "() => window.hostBridge.sendRaw({ source: 'host', protocol: 99, type: 'ircraft:open-channel', id: 'bad-proto', channel: '#x' })"
                )
                wait_event(page, "e.type === 'ircraft:error' && e.id === 'bad-proto' && e.error && e.error.code === 'unsupported-protocol'")
                page.evaluate("() => window.hostBridge.openChannel('canal invalido com espaco')")
                wait_event(page, "e.type === 'ircraft:error' && e.action === 'ircraft:open-channel' && e.error && e.error.code === 'invalid-channel'")
                log("OK ponte rejeita protocolo diferente de 1 e canal inválido com aircraft:error")
                # Desconexão pela ponte.
                page.evaluate("() => window.hostBridge.disconnect()")
                wait_event(page, "e.type === 'ircraft:ack' && e.action === 'ircraft:disconnect'")
                wait_event(page, "e.type === 'ircraft:state' && e.state && e.state.status === 'disconnected'")
                frame = iframe_frame(page, site_url)
                frame.wait_for_selector("#connect-form", state="visible", timeout=15000)
                check("disconnect: host desconecta e iframe volta à tela de conexão", True)
                all_errors.extend(errors)
                ctx.close()

                # ------------------------------------------------------------
                # 2. Fundo de imagem parada
                # ------------------------------------------------------------
                nick_img = f"irI{RUN}"
                ch_img = f"#ircraft-img-{RUN}"
                ctx, page, errors = host_page(
                    browser,
                    host_base,
                    site_url,
                    {
                        "theme": "devtopia",
                        "bg": "image",
                        "bgSrc": "./assets/bg-demo.png",
                        "bgOpacity": "0.8",
                        "chatOpacity": "0.4",
                        "nick": nick_img,
                        "channel": ch_img,
                    },
                )
                ready = wait_ready(page)
                check("imagem: ready anuncia background image", ready["state"]["background"] and ready["state"]["background"]["type"] == "image")
                connect_host(page, nick_img, channel=ch_img)
                frame = iframe_frame(page, site_url)
                frame.wait_for_function("() => { const i = document.querySelector('#chat-backdrop img'); return i && i.complete && i.naturalWidth > 0; }", timeout=15000)
                img = frame.evaluate("() => { const i = document.querySelector('#chat-backdrop img'); return { src: i.currentSrc, complete: i.complete, w: i.naturalWidth, h: i.naturalHeight }; }")
                check("imagem: bgSrc relativo carregou assets/bg-demo.png 1280x720", img["complete"] and img["w"] == 1280 and img["h"] == 720 and "/assets/bg-demo.png" in img["src"], json.dumps(img))
                send_in_iframe(frame, f"texto legível sobre imagem {RUN}")
                page.wait_for_timeout(500)
                m = frame_metrics(frame)
                check("imagem: backdrop sem falha, opacidade 0.8 e véu 0.4", "failed" not in m["backdrop"]["cls"] and abs(m["backdrop"]["opacity"] - 0.8) < 0.01 and abs(rgba_alpha(m["msgBg"]) - 0.4) < 0.01, json.dumps({"bd": m["backdrop"], "msgBg": m["msgBg"]}))
                shot(page, "embed-host-image.png")
                shot(page, "embed-image.png", "#ircraft-frame")
                all_errors.extend(errors)
                ctx.close()

                # ------------------------------------------------------------
                # 3. Fundo de vídeo em loop (mudo, autoplay, inline)
                # ------------------------------------------------------------
                nick_vid = f"irV{RUN}"
                ch_vid = f"#ircraft-vid-{RUN}"
                ctx, page, errors = host_page(
                    browser,
                    host_base,
                    site_url,
                    {
                        "theme": "devtopia",
                        "bg": "video",
                        "bgSrc": "./assets/bg-demo.webm",
                        "bgOpacity": "0.7",
                        "chatOpacity": "0.45",
                        "nick": nick_vid,
                        "channel": ch_vid,
                    },
                )
                ready = wait_ready(page)
                check("vídeo: ready anuncia background video", ready["state"]["background"] and ready["state"]["background"]["type"] == "video")
                connect_host(page, nick_vid, channel=ch_vid)
                frame = iframe_frame(page, site_url)
                frame.wait_for_function("() => { const v = document.querySelector('#chat-backdrop video'); return v && v.readyState >= 2; }", timeout=20000)
                v1 = frame.evaluate("() => { const v = document.querySelector('#chat-backdrop video'); return { paused: v.paused, muted: v.muted, defaultMuted: v.defaultMuted, loop: v.loop, autoplay: v.autoplay, playsInline: v.playsInline, t: v.currentTime, ready: v.readyState, src: v.currentSrc }; }")
                check("vídeo: mudo, loop, autoplay e playsinline", v1["muted"] and v1["defaultMuted"] and v1["loop"] and v1["autoplay"] and v1["playsInline"], json.dumps(v1))
                check("vídeo: carregou assets/bg-demo.webm", "/assets/bg-demo.webm" in v1["src"] and v1["ready"] >= 2, v1["src"])
                page.wait_for_timeout(1200)
                v2 = frame.evaluate("() => { const v = document.querySelector('#chat-backdrop video'); return { paused: v.paused, t: v.currentTime }; }")
                check("vídeo: reproduzindo e currentTime avança", (not v1["paused"]) and (not v2["paused"]) and abs(v2["t"] - v1["t"]) > 0.1, json.dumps({"v1": v1, "v2": v2}))
                send_in_iframe(frame, f"texto legível sobre vídeo {RUN}")
                page.wait_for_timeout(500)
                m = frame_metrics(frame)
                check("vídeo: backdrop sem falha, opacidade 0.7 e véu 0.45", "failed" not in m["backdrop"]["cls"] and abs(m["backdrop"]["opacity"] - 0.7) < 0.01 and abs(rgba_alpha(m["msgBg"]) - 0.45) < 0.01, json.dumps({"bd": m["backdrop"], "msgBg": m["msgBg"]}))
                shot(page, "embed-host-video.png")
                shot(page, "embed-video.png", "#ircraft-frame")
                all_errors.extend(errors)
                ctx.close()

                # ------------------------------------------------------------
                # 4. Cena animada em canvas (waves)
                # ------------------------------------------------------------
                nick_wav = f"irW{RUN}"
                ch_wav = f"#ircraft-wav-{RUN}"
                ctx, page, errors = host_page(
                    browser,
                    host_base,
                    site_url,
                    {
                        "theme": "devtopia",
                        "bg": "waves",
                        "bgOpacity": "0.75",
                        "chatOpacity": "0.3",
                        "nick": nick_wav,
                        "channel": ch_wav,
                    },
                )
                ready = wait_ready(page)
                check("ondas: ready anuncia background waves", ready["state"]["background"] and ready["state"]["background"]["type"] == "waves")
                connect_host(page, nick_wav, channel=ch_wav)
                frame = iframe_frame(page, site_url)
                frame.wait_for_function("() => document.querySelector('#chat-backdrop canvas')?.width > 1", timeout=15000)
                c1 = frame.evaluate("() => document.querySelector('#chat-backdrop canvas').toDataURL()")
                page.wait_for_timeout(700)
                c2 = frame.evaluate("() => document.querySelector('#chat-backdrop canvas').toDataURL()")
                check("ondas: cena animada em canvas muda entre quadros", bool(c1) and c1 != c2, f"len={len(c1)}")
                send_in_iframe(frame, f"texto legível sobre ondas {RUN}")
                page.wait_for_timeout(500)
                m = frame_metrics(frame)
                check("ondas: opacidade 0.75 e véu 0.3", abs(m["backdrop"]["opacity"] - 0.75) < 0.01 and abs(rgba_alpha(m["msgBg"]) - 0.3) < 0.01, json.dumps({"bd": m["backdrop"], "msgBg": m["msgBg"]}))
                shot(page, "embed-host-waves.png")
                shot(page, "embed-waves.png", "#ircraft-frame")
                all_errors.extend(errors)
                ctx.close()

                # ------------------------------------------------------------
                # 5. Modo normal intacto + seletor de tema + URL
                # ------------------------------------------------------------
                ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="pt-BR")
                page = ctx.new_page()
                errors = []
                page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
                page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
                page.goto(site_base(site_url), wait_until="domcontentloaded", timeout=45000)
                page.wait_for_selector("#connect-form", state="visible", timeout=30000)
                page.wait_for_timeout(500)
                info = page.evaluate(
                    """() => ({
                      theme: document.documentElement.dataset.theme,
                      embed: document.documentElement.dataset.embed || null,
                      bg: document.documentElement.dataset.bg || null,
                      hasBg: document.documentElement.classList.contains('has-bg'),
                      topbar: getComputedStyle(document.querySelector('.topbar')).display,
                      hero: getComputedStyle(document.querySelector('.hero')).display,
                      connectTop: getComputedStyle(document.querySelector('.connect-top')).display,
                      backdropHidden: document.querySelector('#chat-backdrop').hidden,
                      logo: document.querySelector('img.brand-mark')?.getAttribute('src'),
                      themeSelect: document.querySelector('.connect-top .theme-select')?.value
                    })"""
                )
                check("modo normal sem parâmetros: tema padrão e interface completa", info["theme"] == "default" and info["embed"] is None and info["bg"] is None and not info["hasBg"] and info["topbar"] == "flex" and info["hero"] == "block" and info["connectTop"] == "flex" and info["backdropHidden"] is True and info["themeSelect"] == "default", json.dumps(info))
                shot(page, "embed-normal-default.png")

                page.goto(site_base(site_url) + "?theme=devtopia", wait_until="domcontentloaded", timeout=45000)
                page.wait_for_selector("#connect-form", state="visible", timeout=30000)
                page.wait_for_timeout(500)
                info = page.evaluate(
                    """() => ({
                      theme: document.documentElement.dataset.theme,
                      embed: document.documentElement.dataset.embed || null,
                      topbar: getComputedStyle(document.querySelector('.topbar')).display,
                      hero: getComputedStyle(document.querySelector('.hero')).display,
                      logo: document.querySelector('img.brand-mark')?.getAttribute('src'),
                      themeSelect: document.querySelector('.connect-top .theme-select')?.value,
                      accent: getComputedStyle(document.querySelector('.hero h1 .accent')).backgroundImage
                    })"""
                )
                check("modo normal ?theme=devtopia: tema aplicado e sem embed", info["theme"] == "devtopia" and info["embed"] is None and info["topbar"] == "flex" and info["hero"] == "block" and info["themeSelect"] == "devtopia" and "logo-devtp.svg" in (info["logo"] or "") and "gradient" in info["accent"], json.dumps(info))
                shot(page, "embed-normal-devtp.png")
                page.select_option(".connect-top .theme-select", "default")
                page.wait_for_function("() => document.documentElement.dataset.theme === 'default'")
                check("seletor de tema troca para default e remove theme da URL", "theme=" not in page.url, page.url)
                page.select_option(".connect-top .theme-select", "devtopia")
                page.wait_for_function("() => document.documentElement.dataset.theme === 'devtopia'")
                check("seletor de tema troca para devtopia e grava theme na URL", "theme=devtopia" in page.url, page.url)

                # Segurança do fundo: bgSrc data: e protocol-relative são ignorados.
                for bad in ["data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", "//example.com/fundo.png", "javascript:alert(1)"]:
                    page.goto(site_base(site_url) + "?bg=image&bgSrc=" + quote(bad, safe=""), wait_until="domcontentloaded", timeout=45000)
                    page.wait_for_selector("#connect-form", state="visible", timeout=30000)
                    page.wait_for_timeout(300)
                    sec = page.evaluate("() => ({ hasBg: document.documentElement.classList.contains('has-bg'), bg: document.documentElement.dataset.bg || null, backdropHidden: document.querySelector('#chat-backdrop').hidden, children: document.querySelector('#chat-backdrop').children.length })")
                    check(f"fundo inseguro ignorado: {bad.split(':')[0]}", not sec["hasBg"] and sec["bg"] is None and sec["backdropHidden"] is True and sec["children"] == 0, json.dumps(sec))
                all_errors.extend(errors)
                ctx.close()

                # ------------------------------------------------------------
                # 6. Origem errada: iframe não fala com quem não é o parentOrigin
                # ------------------------------------------------------------
                ctx, page, errors = host_page(
                    browser,
                    host_base,
                    site_url,
                    {"theme": "devtopia", "parentOrigin": "https://example.com"},
                )
                page.wait_for_timeout(2500)
                wrong = page.evaluate("() => ({ ready: window.__hostState.ready, events: window.__hostState.events.length, loaded: window.__hostState.iframeLoaded })")
                check("segurança: com parentOrigin diferente o iframe não envia ready/eventos ao hospedeiro", wrong["loaded"] and not wrong["ready"] and wrong["events"] == 0, json.dumps(wrong))
                frame = iframe_frame(page, site_url)
                frame.wait_for_selector("#connect-form", state="visible", timeout=20000)
                all_errors.extend(errors)
                ctx.close()

                if all_errors:
                    REPORT["errors"] = all_errors[:20]
                    raise AssertionError("erros de console/página: " + " | ".join(all_errors[:5]))
                log("OK nenhum erro de console ou de página nos cenários")
                log(f"RESULTADO: EMBED/TEMA/FUNDO/PONTE VERIFICADOS ({len(REPORT['checks'])} checagens, {len(REPORT['screenshots'])} capturas)")
            finally:
                browser.close()
    except Exception as exc:
        REPORT["errors"].append(f"{type(exc).__name__}: {exc}")
        log(f"RESULTADO: VERIFICAÇÃO FALHOU: {type(exc).__name__}: {exc}")
        save_outputs()
        raise
    finally:
        server.shutdown()
        server.server_close()
        save_outputs()


if __name__ == "__main__":
    main()
