// Comunicação com o servidor Python (API + banco de dados).
export const dormir = ms => new Promise(r => setTimeout(r, ms));

export const Api = {
  // A sessão fica num cookie HttpOnly que o servidor define: o JavaScript nunca enxerga o token (nada de localStorage).
  aoExpirar: null,                       // definido pelo App: chamado quando a sessão cai (401)
  aoPendencia: null,                     // chamado quando o servidor exige trocar a senha ou aceitar a política (403)
  qs(obj) {
    const p = Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== '');
    return p.length ? '?' + new URLSearchParams(p).toString() : '';
  },
  async chamar(metodo, caminho, corpo) {
    let r;
    try {
      r = await fetch('/api' + caminho, {
        method: metodo,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-TimeTrack': '1' },   // o cabeçalho é a trava anti-CSRF exigida pelo servidor
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined
      });
    } catch {
      throw new Error('Não foi possível falar com o servidor. Ele está rodando? Execute: python servidor.py');
    }
    let dados = null;
    try { dados = await r.json(); } catch { /* resposta sem JSON */ }
    if (dados === null) {
      // Quem respondeu não foi o servidor do TimeTrack (ex.: Live Server do VSCode, que usa a porta 5500)
      throw new Error('O servidor do TimeTrack não respondeu. Feche o Live Server, rode "python servidor.py" no terminal e abra o endereço que ele mostrar (ex.: http://localhost:8080).');
    }
    if (!r.ok) {
      if (r.status === 401 && !caminho.startsWith('/login')) this.aoExpirar && this.aoExpirar();
      if (r.status === 403 && ['TROCAR_SENHA', 'ACEITE_PENDENTE'].includes(dados.codigo)) this.aoPendencia && this.aoPendencia();
      const e = new Error(dados.erro || 'Algo deu errado. Tente novamente.');
      e.status = r.status; e.dados = dados;
      throw e;
    }
    return dados;
  },
  get(c) { return this.chamar('GET', c); },
  post(c, b = {}) { return this.chamar('POST', c, b); },
  put(c, b = {}) { return this.chamar('PUT', c, b); },
  del(c) { return this.chamar('DELETE', c); }
};
