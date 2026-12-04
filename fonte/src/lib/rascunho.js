// Dados do cadastro de funcionário que passam da tela "Criar conta" para a tela do rosto.
// Ficam só na memória da página (nunca na URL nem no navegador): se a página for recarregada, o cadastro recomeça.
let guardado = null;
export const Rascunho = {
  ler: () => guardado,
  salvar: dados => { guardado = { ...(guardado || {}), ...dados }; },
  limpar: () => { guardado = null; }
};
