// Administrador escolhe a empresa das telas de gestão; a empresa usa sempre a própria.
import { useEffect, useState } from 'react';
import { Api } from './lib/api.js';
import { useSessao } from './contexto.jsx';

export function useEmpresaAlvo() {
  const { usuario, empresaAlvo, setEmpresaAlvo } = useSessao();
  const [empresas, setEmpresas] = useState(usuario.tipo === 'admin' ? null : []);
  const [erro, setErro] = useState('');

  useEffect(() => {
    if (usuario.tipo !== 'admin') return;
    let vivo = true;
    Api.get('/admin/usuarios' + Api.qs({ tipo: 'empresa' })).then(({ usuarios }) => {
      if (!vivo) return;
      setEmpresas(usuarios);
      if (!usuarios.some(e => e.id === empresaAlvo)) setEmpresaAlvo(usuarios[0] ? usuarios[0].id : null);
    }).catch(e => vivo && setErro(e.message));
    return () => { vivo = false; };
  }, []); // eslint-disable-line

  const ehAdmin = usuario.tipo === 'admin';
  const empresaId = ehAdmin ? empresaAlvo : usuario.id;
  const pronto = !ehAdmin || empresas !== null;
  const seletor = ehAdmin && empresas !== null ? (
    <div className="seletor-empresa">
      {empresas.length ? (
        <>
          <label htmlFor="sel-empresa">Empresa</label>
          <select id="sel-empresa" className="entrada compacto" value={empresaAlvo ?? ''} onChange={e => setEmpresaAlvo(+e.target.value)}>
            {empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
          </select>
        </>
      ) : <span className="suave">Nenhuma empresa cadastrada ainda.</span>}
    </div>
  ) : null;
  return { empresaId, pronto, seletor, erro, ehAdmin, qs: Api.qs({ empresa_id: ehAdmin ? empresaId : null }) };
}
