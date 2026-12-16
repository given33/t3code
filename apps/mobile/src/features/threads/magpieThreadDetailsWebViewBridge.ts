import { requireMagpieSessionTransport } from "../../connection/magpieSession";

export const threadDetailsPath = (environmentId: string, threadId: string) =>
  `/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;

export async function prepareThreadDetailsSurface(environmentId: string, threadId: string) {
  const { getMagpieOmniBridge } = await import("../../native/magpieBridge");
  const bridge = getMagpieOmniBridge();
  const transport = requireMagpieSessionTransport();
  const state = transport.getHostState();
  if (!bridge || state.environmentId !== environmentId) throw new Error("Host unavailable");
  const result = await bridge.prepareWebSurface({
    hostId: state.hostId,
    generation: state.generation,
    routePath: threadDetailsPath(environmentId, threadId),
  });
  if (transport.getHostState() !== state || !transport.isActive()) throw new Error("Host changed");
  const url = new URL(result.url);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.username ||
    url.password ||
    !/^\/__magpie_enter\/[A-Za-z0-9_-]{43}$/.test(url.pathname)
  )
    throw new Error("Invalid surface");
  return result.url;
}

export function allowsDetailsNavigation(url: string, surface: string) {
  if (url === "about:blank") return true;
  try {
    const target = new URL(url);
    return !target.username && !target.password && target.origin === new URL(surface).origin;
  } catch {
    return false;
  }
}

export function detailsWebLocale(locale: string) {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  if (language === "pt") return "pt-BR";
  return ["zh", "en", "ja", "ko", "de", "es", "fr", "ru", "sv"].includes(language ?? "")
    ? language!
    : "en";
}

export function detailsThemeScript(colorScheme: "light" | "dark", locale = "en") {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Injected theme storage protocol has no user-facing text.
  return `(function(){try{const key="t3code:client-settings:v1",oldValue=localStorage.getItem(key);let settings={};try{const parsed=JSON.parse(oldValue||"{}");if(parsed&&typeof parsed==="object"&&!Array.isArray(parsed))settings=parsed;}catch{}const newValue=JSON.stringify({...settings,language:${JSON.stringify(detailsWebLocale(locale))}});if(newValue!==oldValue){localStorage.setItem(key,newValue);window.dispatchEvent(new StorageEvent("storage",{key,oldValue,newValue,storageArea:localStorage}));}localStorage.setItem("t3code:theme-follow-system","false");localStorage.setItem("t3code:theme-appearance-mode",${JSON.stringify(colorScheme)});window.dispatchEvent(new StorageEvent("storage",{key:"t3code:theme-appearance-mode",newValue:${JSON.stringify(colorScheme)}}));}catch{}document.documentElement?.classList.toggle("dark",${colorScheme === "dark"});})();true;`;
}

export function detailsCoordinatorScript(routePath: string) {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Injected DOM protocol and CSS, not product copy.
  return `(function initializeDetails(){
    if(window.__MAGPIE_WEB_DETAILS__)return;
    if(!document.documentElement){
      document.addEventListener("DOMContentLoaded",initializeDetails,{once:true});
      return;
    }
    let route=${JSON.stringify(routePath)};const root=document.documentElement;
    const setClass=(name,on)=>{if(root.classList.contains(name)!==on)root.classList.toggle(name,on);};
    setClass("magpie-booting",true);
    const matchesRoute=()=>{
      if(location.pathname===route)return true;
      const path=location.pathname.split("/");
      const expected=route.split("/");
      try{
        return path.length===3&&expected.length===3&&path.every((part,index)=>decodeURIComponent(part)===decodeURIComponent(expected[index]));
      }catch{return false;}
    };
    setClass("magpie-thread-route",matchesRoute());
    let attempts=0,retryTimer=0,frame=0,last="",disposed=false,paused=false,openingCard=false,shown=false;
    const style=document.createElement("style");style.textContent=\`
      html.magpie-booting body{opacity:0!important;pointer-events:none!important}
      html.magpie-thread-route:not(.magpie-feature),html.magpie-thread-route:not(.magpie-feature) body{background:transparent!important}
      html.magpie-thread-route:not(.magpie-feature) body{visibility:hidden!important;pointer-events:none!important}
      html.magpie-feature,html.magpie-feature body{background:var(--background)!important}
      html.magpie-thread-route [data-thread-details-card],html.magpie-thread-route [data-thread-details-card] *{visibility:visible!important;pointer-events:auto!important}
      html.magpie-thread-route [data-thread-details-card]{position:fixed!important;top:6px!important;right:12px!important;left:auto!important;bottom:auto!important;width:min(calc(var(--thread-details-panel-width,17.5rem) + 1rem),calc(100vw - 24px))!important;max-height:calc(100dvh - 16px)!important;z-index:40!important}
      html.magpie-thread-route [data-thread-details-card]{background:#ffffff!important;opacity:1!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;border:1px solid rgba(0,0,0,.1)!important;box-shadow:0 8px 30px rgba(0,0,0,.14)!important}
      html.dark.magpie-thread-route [data-thread-details-card]{background:#18181b!important;border-color:rgba(255,255,255,.16)!important}
      html.magpie-thread-route [data-thread-details-card] [data-slot="scroll-area-viewport"]{-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
      html.magpie-thread-route .magpie-details-ancestor{overflow:visible!important;contain:none!important;transform:none!important;translate:none!important;scale:none!important;filter:none!important;perspective:none!important;clip-path:none!important;isolation:auto!important;will-change:auto!important;pointer-events:none!important}
      [data-magpie-details-dismiss]{display:none}
      html.magpie-details [data-magpie-details-dismiss]{display:block!important;position:fixed!important;inset:0!important;background:transparent!important;visibility:visible!important;pointer-events:auto!important;z-index:39!important}
      html.magpie-thread-route :is([data-slot="sheet-backdrop"],[data-slot="sheet-viewport"],[data-slot="sheet-popup"],[data-right-panel-sheet]){visibility:visible!important;pointer-events:auto!important;z-index:60!important}
      html.magpie-thread-route :is([data-slot="sheet-backdrop"],[data-slot="sheet-viewport"],[data-slot="sheet-popup"],[data-right-panel-sheet]) *{visibility:visible!important;pointer-events:auto!important}
      html.magpie-thread-route :is([data-slot="sheet-backdrop"],[data-slot="sheet-viewport"],[data-slot="sheet-popup"],[data-right-panel-sheet]){position:fixed!important;inset:0!important;width:100%!important;max-width:none!important;height:100%!important;max-height:none!important;border-radius:0!important}
      html.magpie-thread-route [data-slot="sheet-viewport"]{padding:0!important}
      html.magpie-thread-route :is([data-slot="dialog-backdrop"],[data-slot="dialog-viewport"],[data-slot="dialog-popup"],[role="dialog"]:not([data-slot="sheet-popup"]):not([data-right-panel-sheet]):not([data-slot="popover-popup"]),[role="alertdialog"]):not([data-thread-details-card]):not(:has([data-thread-details-card])){visibility:visible!important;pointer-events:auto!important;z-index:80!important}
      html.magpie-thread-route :is([data-slot="dialog-backdrop"],[data-slot="dialog-viewport"],[data-slot="dialog-popup"],[role="dialog"],[role="alertdialog"]):not([data-thread-details-card]):not(:has([data-thread-details-card])) *{visibility:visible!important;pointer-events:auto!important}
      html.magpie-dialog [data-slot="dialog-popup"]{max-width:calc(100vw - 32px)!important;max-height:calc(100dvh - 32px - env(safe-area-inset-top,0px))!important}
      html.magpie-dialog [data-slot="dialog-viewport"]{padding-top:calc(16px + env(safe-area-inset-top,0px))!important}
      html.magpie-thread-route :is([data-slot="popover-backdrop"],[data-slot="popover-positioner"]:not(:has([data-thread-details-card])),[data-slot="popover-popup"]:not([data-thread-details-card]):not(:has([data-thread-details-card])),[data-slot="menu-positioner"],[data-slot="menu-popup"],[data-slot="tooltip-positioner"],[data-slot="tooltip-popup"],[data-slot="toast-viewport"],[role="menu"],[role="listbox"],[role="tooltip"]){visibility:visible!important;pointer-events:auto!important;z-index:130!important}
      html.magpie-thread-route :is([data-slot="popover-popup"],[data-slot="menu-popup"],[data-slot="tooltip-popup"],[data-slot="toast-viewport"],[role="menu"],[role="listbox"],[role="tooltip"]) *{visibility:visible!important;pointer-events:auto!important}
      html.magpie-thread-route.magpie-dialog [data-thread-details-card],html.magpie-thread-route.magpie-dialog [data-thread-details-card] *{pointer-events:none!important}
    \`;root.appendChild(style);
    const dismissLayer=document.createElement("div");dismissLayer.setAttribute("data-magpie-details-dismiss","");dismissLayer.setAttribute("aria-hidden","true");
    const mountDismissLayer=()=>{if(document.body&&!dismissLayer.isConnected)document.body.appendChild(dismissLayer);};
    const sheetsSelector='[data-slot="sheet-popup"],[data-right-panel-sheet]';
    const dialogsSelector='[data-slot="dialog-popup"],[role="dialog"],[role="alertdialog"]';
    const floatingSelector='[data-slot="popover-popup"],[data-slot="menu-popup"],[role="menu"],[role="listbox"]';
    const panelsSelector='[data-slot="sheet-popup"],[data-right-panel-sheet],[data-slot="dialog-popup"],[role="dialog"],[role="alertdialog"]';
    const visible=e=>{
      if(e.closest('[hidden],[data-closed],[aria-hidden="true"]')||e.hasAttribute("data-ending-style")||e.getAttribute("data-state")==="closed")return false;
      const css=getComputedStyle(e);
      return e.style.display!=="none"&&e.style.visibility!=="hidden"&&css.display!=="none"&&css.visibility!=="hidden"&&Number.parseFloat(css.opacity)!==0&&[...e.getClientRects()].some(rect=>rect.width>0&&rect.height>0);
    };
    const resetRetries=()=>{window.clearTimeout(retryTimer);retryTimer=0;attempts=0;};
    const pathParts=path=>{try{return path.split("/").slice(1).map(decodeURIComponent);}catch{return [];}};
    const routeChild=path=>{
      const [environmentId,parent]=pathParts(route),parts=pathParts(path);
      return parts.length===2&&parts[0]===environmentId&&parts[1]!==parent?parts[1]:null;
    };
    const isHandoff=path=>{
      const [source]=pathParts(route),parts=pathParts(path);
      if(!source||!parts.every(part=>part.trim()&&!part.includes("/")&&!part.includes("\\\\")))return false;
      if(parts.length===4)return parts[0]==="linked"&&parts[1]===source&&parts[2]!==source;
      return parts.length===2&&parts[0]!==source&&!["settings","projects","draft","threads","linked"].includes(parts[0]);
    };
    let handedOff=false,childIds=new Set();
    const openChild=threadId=>{
      const [environmentId,parent]=pathParts(route);
      if(!threadId||threadId===parent||!environmentId||!window.ReactNativeWebView||handedOff)return false;
      handedOff=true;last="";
      window.ReactNativeWebView.postMessage(JSON.stringify({type:"openSubagent",environmentId,threadId,route}));
      return true;
    };
    const panelChild=sheet=>{
      const pane=sheet.querySelector("[data-side-chat-pane]");
      if(pane&&visible(pane))return pane.getAttribute("data-side-chat-pane");
      if(!sheet.matches("[data-right-panel-sheet]")&&!sheet.querySelector("[data-right-panel-surface-content]"))return null;
      try{
        const panel=JSON.parse(localStorage.getItem("t3code:right-panel-state:v2"))?.state?.byThreadKey?.[pathParts(route).join(":")];
        return panel?.isOpen!==false&&panel?.activeSurfaceId?.startsWith("thread:")?panel.activeSurfaceId.slice(7):null;
      }catch{return null;}
    };
    const click=event=>{
      if(disposed||paused||!shown||!matchesRoute()||event.target.closest?.("[data-subagent-action]"))return;
      const button=event.target.closest?.("[data-subagent-panel-row] > button:not(:disabled)");
      const rowId=button?.parentElement?.getAttribute("data-subagent-panel-row");
      if(childIds.has(rowId)&&openChild(rowId)){event.preventDefault();event.stopImmediatePropagation();return;}
      const link=event.target.closest?.("[data-thread-details-card] a[href],[data-subagent-panel-row] a[href]");
      if(!link)return;
      const href=link.getAttribute("href");
      let child=null;
      try{
        const url=new URL(href,location.href);
        if(url.origin===location.origin)child=routeChild(url.pathname);
        else if(href.startsWith("thread:"))child=decodeURIComponent(href.slice(7));
      }catch{return;}
      if(openChild(child)){event.preventDefault();event.stopImmediatePropagation();}
    };
    function update(){
      frame=0;
      if(disposed||paused)return;
      mountDismissLayer();
      const onRoute=matchesRoute();
      if(shown&&!onRoute&&isHandoff(location.pathname)){
        if(!handedOff){
          handedOff=true;tap=null;resetRetries();setClass("magpie-booting",true);
          window.ReactNativeWebView?.postMessage(JSON.stringify({type:"handoff",route}));
        }
        return;
      }
      if(shown&&!onRoute&&openChild(routeChild(location.pathname))){
        history.replaceState(null,"",route);window.dispatchEvent(new PopStateEvent("popstate"));return;
      }
      setClass("magpie-thread-route",onRoute);
      const focusKey="details:"+route.slice(1).split("/").map(decodeURIComponent).join(":");
      const candidate=document.querySelector("[data-thread-details-card]");
      const cardKey=candidate?.closest('[data-workspace-focus-key^="details:"]')?.getAttribute("data-workspace-focus-key");
      const card=onRoute&&candidate&&(!cardKey||cardKey===focusKey)&&visible(candidate)?candidate:null;
      for(const e of document.querySelectorAll(".magpie-details-ancestor"))if(!card||!e.contains(card))e.classList.remove("magpie-details-ancestor");
      if(card)for(let e=card.parentElement;e&&e!==document.body;e=e.parentElement)if(!e.classList.contains("magpie-details-ancestor"))e.classList.add("magpie-details-ancestor");
      const sheets=[...document.querySelectorAll(sheetsSelector)].filter(visible);
      if(shown&&onRoute)for(const sheet of sheets){
        if(!openChild(panelChild(sheet)))continue;
        sheet.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true}));
        if(visible(sheet))sheet.querySelector('[data-slot="sheet-close"]')?.click();
        return;
      }
      const dialogs=[...document.querySelectorAll(dialogsSelector)].filter(e=>visible(e)&&!e.contains(card)&&!e.closest(sheetsSelector+","+floatingSelector));
      if(card)shown=true;
      const mode=!shown?"details":sheets.length?"sheet":!onRoute?"feature":dialogs.length?"dialog":"details";
      const ready=mode!=="details"||!!card;
      setClass("magpie-dialog",mode==="dialog");
      setClass("magpie-details",mode==="details"&&!!card);
      setClass("magpie-feature",mode==="feature");
      if(ready){setClass("magpie-booting",false);resetRetries();}
      if(onRoute&&mode==="details"&&!card&&!retryTimer&&attempts<16){
        const toggle=document.querySelector("[data-thread-panel-toggle] button");
        if(toggle&&!toggle.disabled){
          const delay=Math.min(1000,50*2**attempts++);
          retryTimer=window.setTimeout(()=>{retryTimer=0;schedule();},delay);
          if(!candidate&&!toggle.matches('[aria-expanded="true"],[aria-pressed="true"],[data-popup-open],[data-pressed]')){
            openingCard=true;try{toggle.click();}finally{openingCard=false;}
          }
        }
      }
      const state=JSON.stringify({type:"viewState",mode,ready,route});
      if(state!==last){last=state;window.ReactNativeWebView?.postMessage(state);}
    }
    const schedule=()=>{if(!disposed&&!paused&&!frame)frame=requestAnimationFrame(update);};
    window.__MAGPIE_WEB_DETAILS__={setRoute(nextRoute){
      if(typeof nextRoute!=="string"||!nextRoute.startsWith("/")||nextRoute.startsWith("//"))return;
      if(nextRoute===route&&matchesRoute())return;
      tap=null;this.backToDetails();route=nextRoute;last="";shown=false;handedOff=false;resetRetries();setClass("magpie-booting",true);
      history.replaceState(null,"",route);window.dispatchEvent(new PopStateEvent("popstate"));schedule();
    },pause(){
      if(disposed||paused)return;
      tap=null;paused=true;observer.disconnect();resetRetries();window.cancelAnimationFrame(frame);frame=0;
      if(shown&&!isHandoff(location.pathname))this.backToDetails();
    },resume(nextRoute){
      if(disposed)return;
      if(paused){paused=false;last="";observe();}
      this.setRoute(nextRoute);schedule();
    },refreshVisible(nextRoute,children=[]){
      if(disposed)return;
      childIds=new Set(children);
      handedOff=false;
      this.resume(nextRoute);
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("online"));
    },backToDetails(){
      resetRetries();
      const overlays=[...document.querySelectorAll(panelsSelector+',[data-slot="popover-popup"],[data-slot="menu-popup"],[role="menu"],[role="listbox"]')].filter(e=>visible(e)&&!e.matches("[data-thread-details-card]")&&!e.querySelector("[data-thread-details-card]"));
      for(const panel of overlays.reverse()){
        panel.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true}));
        const close=panel.querySelector('[data-slot="sheet-close"],[data-slot="dialog-close"],[data-slot="popover-close"],button[aria-label="Close"],button[aria-label="关闭"]');close?.click();
      }
      if(!matchesRoute()){history.replaceState(null,"",route);window.dispatchEvent(new PopStateEvent("popstate"));}
      schedule();
    }};
    let tap=null;
    const outside=e=>{
      if(disposed||paused||openingCard||!matchesRoute()||!root.classList.contains("magpie-details"))return false;
      const card=document.querySelector("[data-thread-details-card]");
      if(e.target!==dismissLayer||!card||!visible(card))return false;
      if([...document.querySelectorAll(panelsSelector+','+floatingSelector)].some(panel=>visible(panel)&&!panel.contains(card)))return false;
      e.preventDefault();e.stopImmediatePropagation();return true;
    };
    const pointerdown=e=>{
      tap=null;
      if(e.isPrimary!==false&&e.button===0&&outside(e))tap={id:e.pointerId,x:e.clientX,y:e.clientY};
    };
    const moved=e=>Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>=8;
    const pointermove=e=>{if(tap&&(tap.id!==e.pointerId||moved(e)))tap=null;};
    const pointercancel=()=>{tap=null;};
    const pointerup=e=>{
      const dismiss=tap&&tap.id===e.pointerId&&!moved(e)&&outside(e);
      tap=null;
      if(dismiss)window.ReactNativeWebView?.postMessage(JSON.stringify({type:"dismiss",route}));
    };
    dismissLayer.addEventListener("click",outside);
    const handlers={pointerdown,pointermove,pointerup,pointercancel,click};
    for(const [name,handler] of Object.entries(handlers))document.addEventListener(name,handler,true);
    window.addEventListener("popstate",schedule);
    window.navigation?.addEventListener("currententrychange",schedule);
    const watched=panelsSelector+',[data-thread-details-card],[data-thread-panel-toggle],[data-side-chat-pane],[data-right-panel-surface-content]';
    const affectsPanel=node=>node.nodeType===1&&(node.matches(watched)||node.querySelector(watched));
    const observer=new MutationObserver(records=>{
      if(frame||paused)return;
      if(matchesRoute()!==root.classList.contains("magpie-thread-route")){schedule();return;}
      for(const record of records){
        if(record.target===root)continue;
        if(record.type==="childList"?Array.from(record.addedNodes).some(affectsPanel)||Array.from(record.removedNodes).some(affectsPanel):affectsPanel(record.target)||record.target.closest("[data-thread-panel-toggle]")){
          schedule();return;
        }
      }
    });
    const observe=()=>observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:["data-workspace-focus-key","data-state","data-open","data-closed","data-ending-style","aria-expanded","aria-hidden","hidden","style","class","disabled"]});
    observe();
    window.__MAGPIE_WEB_DETAILS__.dispose=()=>{disposed=true;observer.disconnect();resetRetries();window.cancelAnimationFrame(frame);window.removeEventListener("popstate",schedule);window.navigation?.removeEventListener("currententrychange",schedule);for(const e of document.querySelectorAll(".magpie-details-ancestor"))e.classList.remove("magpie-details-ancestor");root.classList.remove("magpie-booting","magpie-thread-route","magpie-details","magpie-dialog","magpie-feature");for(const [name,handler] of Object.entries(handlers))document.removeEventListener(name,handler,true);dismissLayer.remove();style.remove();};
    schedule();
  })();true;`;
}

export type DetailsViewMode = "details" | "dialog" | "sheet" | "feature";

export function parseDetailsViewState(
  data: string,
):
  | { mode: DetailsViewMode; ready: boolean; route?: string }
  | { type: "dismiss"; route?: string }
  | { type: "handoff"; route: string }
  | { type: "openSubagent"; environmentId: string; threadId: string; route?: string }
  | null {
  let state: unknown;
  try {
    state = JSON.parse(data);
  } catch {
    return null;
  }
  const route =
    typeof state === "object" &&
    state !== null &&
    "route" in state &&
    typeof state.route === "string"
      ? { route: state.route }
      : {};
  if (typeof state === "object" && state !== null && "type" in state && state.type === "dismiss")
    return { type: "dismiss", ...route };
  if (
    typeof state === "object" &&
    state !== null &&
    "type" in state &&
    state.type === "handoff" &&
    route.route
  ) {
    return { type: "handoff", route: route.route };
  }
  if (
    typeof state === "object" &&
    state !== null &&
    "type" in state &&
    state.type === "openSubagent" &&
    "environmentId" in state &&
    typeof state.environmentId === "string" &&
    state.environmentId.trim() &&
    "threadId" in state &&
    typeof state.threadId === "string" &&
    state.threadId.trim() &&
    !/[\x00-\x1f/\\]/.test(state.threadId)
  ) {
    return {
      type: "openSubagent",
      environmentId: state.environmentId,
      threadId: state.threadId,
      ...route,
    };
  }
  if (
    typeof state !== "object" ||
    state === null ||
    !("type" in state) ||
    state.type !== "viewState" ||
    !("mode" in state) ||
    (state.mode !== "details" &&
      state.mode !== "dialog" &&
      state.mode !== "sheet" &&
      state.mode !== "feature")
  )
    return null;
  return {
    mode: state.mode,
    ready: "ready" in state && state.ready === true,
    ...route,
  };
}
