const OPEN_IMAGE_METHOD = "t3/notifications/open-image";
const openImageListener = (post: (message: string) => string) =>
  `window.addEventListener("click",function(e){var t=e.composedPath()[0],u;if(!e.isTrusted||e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||!t||t.tagName!=="IMG"||t.closest("a[href],button"))return;u=t.currentSrc||t.src;if(u)setTimeout(function(){var g=[],i=-1;if(e.defaultPrevented)return;Array.prototype.forEach.call(document.images,function(m){var v=m.currentSrc||m.src;if(!v||m.closest("a[href],button"))return;if(m===t)i=g.length;g.push({src:v,name:m.alt||m.title||""});});${post(`{jsonrpc:"2.0",method:${JSON.stringify(OPEN_IMAGE_METHOD)},params:{src:u,name:t.alt||t.title||"",images:g,index:i}}`)};});});`;

/**
 * A native WebView loads the render as its top page, where the bootstrap's frame bridge stays off.
 * Inject this there and read its messages with `readHtmlRenderImageRequest`.
 */
export const HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT = `(function(){${openImageListener((message) => `window.ReactNativeWebView.postMessage(JSON.stringify(${message}))`)}})();true;`;
