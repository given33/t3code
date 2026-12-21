import { requireMagpieSessionTransport } from "../../connection/magpieSession";
import type { MagpieSessionHandle } from "../../native/magpieBridge";

export const threadDetailsPath = (environmentId: string, threadId: string) =>
  `/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;

export const threadDetailsTriggerId = (environmentId: string, threadId: string) =>
  `magpie-details${threadDetailsPath(environmentId, threadId)}`;

export async function prepareThreadDetailsSurface(
  environmentId: string,
  threadId: string,
  expected: MagpieSessionHandle,
) {
  const transport = requireMagpieSessionTransport();
  const session = transport.nativeSessionForEnvironment(environmentId);
  if (
    !session ||
    session.state.environmentId !== environmentId ||
    session.state.hostId !== expected.hostId ||
    session.state.generation !== expected.generation
  )
    throw new Error("Host unavailable");
  const { hostId, generation, permissions, httpBaseUrl, wsUrl } = session.state;
  const entry = await session.prepareSurface(
    { hostId, generation },
    threadDetailsPath(environmentId, threadId),
  );
  const currentSession = transport.nativeSessionForEnvironment(environmentId);
  const current = currentSession?.state;
  if (
    !current ||
    currentSession.prepareSurface !== session.prepareSurface ||
    current.environmentId !== environmentId ||
    current.hostId !== hostId ||
    current.generation !== generation ||
    current.httpBaseUrl !== httpBaseUrl ||
    current.wsUrl !== wsUrl ||
    current.permissions?.actions !== permissions?.actions ||
    current.permissions?.readOnly !== permissions?.readOnly ||
    current.permissions?.terminal !== permissions?.terminal
  )
    throw new Error("Host changed");
  return entry.href;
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
    let warmTimer=0,linkedNames="",pendingRow=null;
    const setVisibleRoute=path=>{
      if((root.dataset.magpieDetailsRoute||"")===path)return;
      if(path)root.dataset.magpieDetailsRoute=path;
      else delete root.dataset.magpieDetailsRoute;
      window.dispatchEvent(new Event("magpie-details-visibility"));
    };
    const style=document.createElement("style");style.textContent=\`
      html.magpie-booting body{opacity:0!important;pointer-events:none!important}
      html.magpie-thread-route:not(.magpie-feature),html.magpie-thread-route:not(.magpie-feature) body{background:transparent!important}
      html.magpie-thread-route:not(.magpie-feature) body{visibility:hidden!important;pointer-events:none!important}
      html.magpie-details,html.magpie-details body{overflow:hidden!important;overscroll-behavior:none!important;touch-action:pan-y!important}
      html.magpie-details body{isolation:isolate!important}
      html.magpie-feature,html.magpie-feature body{background:var(--background)!important}
      html.magpie-panel [data-side-chat-pane] [data-chat-composer-mobile-collapsed="true"]:has([data-chat-composer-resting-controls]):not(:has([data-chat-composer-footer])){
        position:relative;
        & > :has(> [data-chat-composer-transition-prompt]){min-height:48px}
        & [data-chat-composer-transition-actions]{position:absolute;right:8px;bottom:8px}
        & :has(> [data-chat-composer-resting-controls]){left:8px;right:48px;bottom:8px;height:32px;display:flex;align-items:center}
      }
      html.magpie-panel [data-side-chat-pane] [data-chat-provider-model-picker]{min-width:0;flex-shrink:1}
      html.magpie-panel [data-side-chat-pane] [data-chat-provider-model-picker-label]{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      html.magpie-pad.magpie-panel:not(.magpie-resized) [data-preview-panel-mode="inline"][data-preview-panel-maximized="false"]:not([data-workspace-unavailable="true"]):has([data-side-chat-pane]){--resizable-width:var(--magpie-panel-width,clamp(320px,30vw,420px))!important}
      html.magpie-pad.magpie-panel [data-testid="timeline-minimap"]{left:auto!important;right:0!important;width:44px!important}
      html.magpie-pad.magpie-panel [data-testid="timeline-minimap"]>div>div{left:auto!important;right:0!important;width:44px!important;touch-action:none}
      html.magpie-pad.magpie-panel [data-minimap-strip]{left:auto!important;right:12px!important;transform-origin:right center!important;width:24px!important}
      html.magpie-pad.magpie-panel [data-minimap-strip]:is(.scale-x-100,[class*="0.667"],[class*="0.417"]){width:48px!important}
      html.magpie-pad.magpie-panel [data-minimap-strip]~span:not([data-minimap-strip]){left:auto!important;right:64px!important;max-width:min(320px,calc(100vw - 80px))}
      html.magpie-pad.magpie-panel [data-testid="timeline-minimap"]>div>div>span{left:50%!important}
      html.magpie-thread-route [data-thread-details-card],html.magpie-thread-route [data-thread-details-card] *{visibility:visible!important;pointer-events:auto!important}
      html.magpie-thread-route [data-thread-details-card]{position:fixed!important;top:6px!important;right:12px!important;left:auto!important;bottom:auto!important;translate:var(--magpie-details-shift,none)!important;box-sizing:border-box!important;min-width:0!important;width:min(296px,var(--magpie-details-limit,calc(100vw - 24px)))!important;max-height:calc(100dvh - 16px)!important;z-index:40!important}
      html.magpie-thread-route [data-thread-details-card]{background:#ffffff!important;opacity:1!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;border:1px solid rgba(0,0,0,.1)!important;box-shadow:0 8px 30px rgba(0,0,0,.14)!important}
      html.dark.magpie-thread-route [data-thread-details-card]{background:#18181b!important;border-color:rgba(255,255,255,.16)!important}
      html.magpie-thread-route [data-thread-details-card] [data-slot="scroll-area-viewport"]{-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
      html.magpie-thread-route .magpie-details-ancestor{overflow:visible!important;contain:none!important;transform:none!important;translate:none!important;scale:none!important;filter:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;perspective:none!important;clip-path:none!important;isolation:auto!important;will-change:auto!important;pointer-events:none!important}
      [data-magpie-details-dismiss]{display:none}
      html.magpie-details [data-magpie-details-dismiss]{display:block!important;position:fixed!important;inset:0!important;background:transparent!important;visibility:visible!important;pointer-events:auto!important;z-index:-1!important}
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
      html.magpie-thread-route [data-slot="menu-popup"] [data-magpie-linked-names][aria-disabled="true"]:has([role="status"]){flex-wrap:wrap;pointer-events:none!important}
      [data-magpie-linked-names][aria-disabled="true"]:has([role="status"])::before{content:attr(data-magpie-linked-names);white-space:pre-line;overflow-wrap:anywhere;flex-basis:100%;line-height:1.75}
    \`;root.appendChild(style);
    const dismissLayer=document.createElement("div");dismissLayer.setAttribute("data-magpie-details-dismiss","");dismissLayer.setAttribute("aria-hidden","true");
    const mountDismissLayer=()=>{if(document.body&&!dismissLayer.isConnected)document.body.appendChild(dismissLayer);};
    let placement={},observedCard=null,shift=0;
    const positionCard=card=>{
      const viewport=window.visualViewport;
      const pageWidth=root.clientWidth||window.innerWidth;
      const start=Math.max(0,viewport?.offsetLeft||0);
      const width=Math.min(pageWidth-start,viewport?.width||pageWidth);
      if(width<=0)return;
      const scale=placement.width?width/placement.width:1;
      const left=start+12+(placement.left||0)*scale;
      const right=start+width-12-(placement.right||0)*scale;
      const limit=Math.max(0,right-left)+"px";
      if(root.style.getPropertyValue("--magpie-details-limit")!==limit)root.style.setProperty("--magpie-details-limit",limit);
      const rect=card.getBoundingClientRect();
      if(!rect.width)return;
      const center=placement.anchor==null?right:start+placement.anchor*scale;
      const target=Math.max(left,Math.min(center-rect.width/2,right-rect.width));
      const delta=target-rect.left;
      if(Math.abs(delta)>0.25){
        shift+=delta;
        root.style.setProperty("--magpie-details-shift",shift+"px");
      }
    };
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
    // Older hosted panels have a single disabled spinner. Decorate only that row, never a destination.
    const showNames=card=>{
      const trigger=linkedNames&&card?.querySelector('[data-composer-context-control][aria-haspopup="menu"][aria-expanded="true"][aria-controls]');
      const menu=trigger&&document.getElementById(trigger.getAttribute("aria-controls"));
      const row=menu&&menu.matches('[data-slot="menu-popup"]')&&menu.querySelector('[data-slot="menu-group"]:not([data-handoff-options]) [data-slot="menu-item"][aria-disabled="true"]:has([role="status"])');
      if(pendingRow&&pendingRow!==row)pendingRow.removeAttribute("data-magpie-linked-names");
      pendingRow=row||null;
      if(pendingRow&&pendingRow.dataset.magpieLinkedNames!==linkedNames)pendingRow.dataset.magpieLinkedNames=linkedNames;
    };
    const pathParts=path=>{try{return path.split("/").slice(1).map(decodeURIComponent);}catch{return [];}};
    const isHandoff=path=>{
      const [source]=pathParts(route),parts=pathParts(path);
      if(!source||!parts.every(part=>part.trim()&&!part.includes("/")&&!part.includes("\\\\")))return false;
      if(parts.length===4)return parts[0]==="linked"&&parts[1]===source&&parts[2]!==source;
      return parts.length===2&&parts[0]!==source&&!["settings","projects","draft","threads","linked"].includes(parts[0]);
    };
    let handedOff=false,webPanel=false;
    const workspaceSelector='[data-preview-panel-mode="inline"],[data-preview-panel-mode="sheet"],[data-right-panel-sheet]';
    const panelOpen=panel=>{
      if(panel.closest('[hidden],[data-closed],[data-ending-style],[data-state="closed"],[data-workspace-unavailable="true"]')||!panel.getClientRects().length)return false;
      const key=panel.getAttribute("data-workspace-focus-key");
      return webPanel||key?.startsWith("panel:"+pathParts(route)[0]+":thread:")||!!panel.querySelector("[data-side-chat-pane]");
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
      webPanel=shown&&onRoute&&Array.from(document.querySelectorAll(workspaceSelector)).some(panelOpen);
      setClass("magpie-panel",webPanel);
      if(!webPanel)setClass("magpie-resized",false);
      setClass("magpie-thread-route",onRoute&&!webPanel);
      const focusKey="details:"+route.slice(1).split("/").map(decodeURIComponent).join(":");
      const candidate=Array.from(document.querySelectorAll("[data-thread-details-card]")).find(element=>{
        const key=element.closest('[data-workspace-focus-key^="details:"]')?.getAttribute("data-workspace-focus-key");
        return (!key||key===focusKey)&&visible(element);
      });
      const card=onRoute&&!webPanel&&candidate?candidate:null;
      if(linkedNames||pendingRow)showNames(root.dataset.magpieDetailsRoute===route&&card?.closest('[data-workspace-focus-key^="details:"]')?card:null);
      for(const e of document.querySelectorAll(".magpie-details-ancestor"))if(!card||!e.contains(card))e.classList.remove("magpie-details-ancestor");
      if(card)for(let e=card.parentElement;e&&e!==document.body;e=e.parentElement)if(!e.classList.contains("magpie-details-ancestor"))e.classList.add("magpie-details-ancestor");
      if(observedCard!==card){
        resize?.disconnect();observedCard=card;
        if(card)resize?.observe(card);
      }
      if(card)positionCard(card);
      const sheets=[...document.querySelectorAll(sheetsSelector)].filter(visible);
      const dialogs=[...document.querySelectorAll(dialogsSelector)].filter(e=>visible(e)&&!e.contains(card)&&!e.closest(sheetsSelector+","+floatingSelector));
      if(card)shown=true;
      const mode=!shown?"details":webPanel?"panel":sheets.length?"sheet":!onRoute?"feature":dialogs.length?"dialog":"details";
      const ready=mode!=="details"||!!card;
      setClass("magpie-dialog",mode==="dialog");
      setClass("magpie-details",mode==="details"&&!!card);
      setClass("magpie-feature",mode==="feature");
      if(ready){setClass("magpie-booting",false);resetRetries();}
      if(onRoute&&mode==="details"&&!card&&!retryTimer&&attempts<16){
        const toggle=Array.from(document.querySelectorAll("[data-thread-panel-toggle] button,button[data-thread-panel-toggle]")).find(button=>
          !button.disabled&&!button.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],[data-workspace-unavailable="true"]')&&
          [...button.getClientRects()].some(rect=>rect.width>0&&rect.height>0)
        );
        if(toggle){
          const delay=Math.min(1000,50*2**attempts++);
          retryTimer=window.setTimeout(()=>{retryTimer=0;schedule();},delay);
          if(!candidate&&!toggle.matches('[aria-expanded="true"],[aria-pressed="true"],[data-popup-open],[data-pressed]')){
            openingCard=true;try{toggle.click();}finally{openingCard=false;}
          }
        }
      }
      const state=JSON.stringify({type:"viewState",mode,ready,route});
      if(state!==last){last=state;window.ReactNativeWebView?.postMessage(state);}
      if(warmTimer&&card)window.__MAGPIE_WEB_DETAILS__.pause();
    }
    const schedule=()=>{if(!disposed&&!paused&&!frame)frame=requestAnimationFrame(update);};
    const resize=window.ResizeObserver?new window.ResizeObserver(schedule):null;
    window.__MAGPIE_WEB_DETAILS__={setPlacement(next){
      setClass("magpie-pad",!!next.pad);
      if(next.panelWidth)root.style.setProperty("--magpie-panel-width",next.panelWidth+"px");
      else root.style.removeProperty("--magpie-panel-width");
      placement=next;schedule();
    },setLinkedNames(source,names){
      if(disposed||source!==route||(!matchesRoute()&&names.length))return;
      linkedNames=names.join("\\n");schedule();
    },setRoute(nextRoute){
      if(typeof nextRoute!=="string"||!nextRoute.startsWith("/")||nextRoute.startsWith("//"))return;
      if(nextRoute===route&&matchesRoute())return;
      linkedNames="";showNames(null);setVisibleRoute("");
      tap=null;this.backToDetails();route=nextRoute;last="";shown=false;handedOff=false;resetRetries();setClass("magpie-booting",true);
      history.replaceState(null,"",route);window.dispatchEvent(new PopStateEvent("popstate"));schedule();
    },pause(){
      if(disposed||paused)return;
      window.clearTimeout(warmTimer);warmTimer=0;linkedNames="";showNames(null);setVisibleRoute("");
      tap=null;paused=true;observer.disconnect();resize?.disconnect();observedCard=null;resetRetries();window.cancelAnimationFrame(frame);frame=0;
      if(shown&&!isHandoff(location.pathname))this.backToDetails();
    },resume(nextRoute){
      if(disposed)return;
      if(paused){paused=false;last="";observe();}
      this.setRoute(nextRoute);schedule();
    },prewarm(nextRoute){
      if(disposed||(warmTimer&&route===nextRoute))return;
      window.clearTimeout(warmTimer);
      this.resume(nextRoute);
      warmTimer=window.setTimeout(()=>this.pause(),15000);
    },refreshVisible(nextRoute,canCheckLinks){
      if(disposed)return;
      window.clearTimeout(warmTimer);warmTimer=0;
      handedOff=false;last="";
      this.resume(nextRoute);
      setVisibleRoute(canCheckLinks?route:"");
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
    let tap=null,scrub=null;
    const minimapMouse=(type,e)=>scrub.button.dispatchEvent(new MouseEvent(type,{bubbles:true,clientX:e.clientX,clientY:e.clientY}));
    const outside=e=>{
      if(disposed||paused||openingCard||!matchesRoute()||!root.classList.contains("magpie-details"))return false;
      const card=observedCard;
      if(e.target!==dismissLayer||!card||!visible(card))return false;
      if([...document.querySelectorAll(panelsSelector+','+floatingSelector)].some(panel=>visible(panel)&&!panel.contains(card)))return false;
      e.preventDefault();e.stopImmediatePropagation();return true;
    };
    const pointerdown=e=>{
      tap=null;
      if(webPanel&&placement.pad&&e.isPrimary!==false){
        if(e.target.closest?.('[data-preview-panel-mode="inline"]>[role="separator"]'))setClass("magpie-resized",true);
        const button=e.target.closest?.('[data-testid="timeline-minimap"] button:has([data-minimap-strip])');
        if(button&&e.pointerType==="touch"){
          scrub={button,id:e.pointerId};button.setPointerCapture(e.pointerId);minimapMouse("mousemove",e);
        }
      }
      if(e.isPrimary!==false&&e.button===0&&outside(e))tap={id:e.pointerId,x:e.clientX,y:e.clientY};
    };
    const moved=e=>Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>=8;
    const pointermove=e=>{
      if(tap&&(tap.id!==e.pointerId||moved(e)))tap=null;
      if(scrub&&scrub.id===e.pointerId)minimapMouse("mousemove",e);
    };
    const pointercancel=e=>{tap=null;if(scrub)minimapMouse("mouseout",e);scrub=null;};
    const pointerup=e=>{
      if(scrub&&scrub.id===e.pointerId){minimapMouse("mouseout",e);scrub=null;}
      const dismiss=tap&&tap.id===e.pointerId&&!moved(e)&&outside(e);
      tap=null;
      if(dismiss)window.ReactNativeWebView?.postMessage(JSON.stringify({type:"dismiss",route}));
    };
    dismissLayer.addEventListener("click",outside);
    const handlers={pointerdown,pointermove,pointerup,pointercancel};
    for(const [name,handler] of Object.entries(handlers))document.addEventListener(name,handler,true);
    window.addEventListener("popstate",schedule);
    window.addEventListener("resize",schedule);
    window.visualViewport?.addEventListener("resize",schedule);
    window.visualViewport?.addEventListener("scroll",schedule);
    window.navigation?.addEventListener("currententrychange",schedule);
    const watched=panelsSelector+','+workspaceSelector+',[data-thread-details-card],[data-thread-panel-toggle],[data-side-chat-pane]';
    const affectsPanel=node=>node.nodeType===1&&(node.matches(watched)||node.querySelector(watched));
    const observer=new MutationObserver(records=>{
      if(frame||paused)return;
      if(matchesRoute()!==(webPanel||root.classList.contains("magpie-thread-route"))){schedule();return;}
      for(const record of records){
        if(record.target===root)continue;
        const changed=record.type==="childList"
          ? Array.from(record.addedNodes).some(affectsPanel)||Array.from(record.removedNodes).some(affectsPanel)
          : affectsPanel(record.target);
        if(changed||record.target.closest?.("[data-thread-panel-toggle]")||
          (linkedNames&&record.target.closest?.('[data-composer-context-control],[data-slot="menu-popup"]'))){
          schedule();return;
        }
      }
    });
    const observe=()=>observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:["data-workspace-focus-key","data-workspace-unavailable","data-preview-panel-mode","data-state","data-open","data-closed","data-ending-style","aria-expanded","aria-hidden","aria-disabled","inert","hidden","style","class","disabled"]});
    observe();
    window.__MAGPIE_WEB_DETAILS__.dispose=()=>{
      window.clearTimeout(warmTimer);linkedNames="";showNames(null);setVisibleRoute("");
      root.classList.remove("magpie-pad","magpie-panel","magpie-resized");root.style.removeProperty("--magpie-panel-width");
      disposed=true;observer.disconnect();resize?.disconnect();resetRetries();window.cancelAnimationFrame(frame);
      window.removeEventListener("resize",schedule);
      window.visualViewport?.removeEventListener("resize",schedule);
      window.visualViewport?.removeEventListener("scroll",schedule);
      root.style.removeProperty("--magpie-details-limit");root.style.removeProperty("--magpie-details-shift");
      window.removeEventListener("popstate",schedule);window.navigation?.removeEventListener("currententrychange",schedule);for(const e of document.querySelectorAll(".magpie-details-ancestor"))e.classList.remove("magpie-details-ancestor");root.classList.remove("magpie-booting","magpie-thread-route","magpie-details","magpie-dialog","magpie-feature");for(const [name,handler] of Object.entries(handlers))document.removeEventListener(name,handler,true);dismissLayer.remove();style.remove();
    };
    schedule();
  })();true;`;
}

export type DetailsViewMode = "details" | "dialog" | "sheet" | "panel" | "feature";

export function parseDetailsViewState(
  data: string,
):
  | { mode: DetailsViewMode; ready: boolean; route?: string }
  | { type: "dismiss"; route?: string }
  | { type: "handoff"; route: string }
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
    typeof state !== "object" ||
    state === null ||
    !("type" in state) ||
    state.type !== "viewState" ||
    !("mode" in state) ||
    (state.mode !== "details" &&
      state.mode !== "dialog" &&
      state.mode !== "sheet" &&
      state.mode !== "panel" &&
      state.mode !== "feature")
  )
    return null;
  return {
    mode: state.mode,
    ready: "ready" in state && state.ready === true,
    ...route,
  };
}
