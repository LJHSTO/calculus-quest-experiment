// Derive this site's API credential locally when the deployment uses a password salt.
(() => {
  const statusUrl = new URL("../api/admin/auth/status", document.currentScript.src);
  window.adminLoginCredential = async password => {
    const response = await fetch(statusUrl, {cache: "no-store"});
    if (!response.ok) throw new Error("暂时无法读取管理端登录设置。");
    const {data} = await response.json();
    if (!data || data.tokenRequired === undefined) throw new Error("管理端登录设置无效。");
    if (!data.passwordSalt) return password;
    if (!/^[a-f0-9]{32}$/.test(data.passwordSalt) || !window.crypto.subtle) {
      throw new Error("请通过 HTTPS 管理入口登录。");
    }
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({
      name: "PBKDF2", hash: "SHA-256", iterations: 600000,
      salt: encoder.encode("calculus-quest/admin/v1/" + data.passwordSalt)
    }, key, 256);
    return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, "0")).join("");
  };
})();
