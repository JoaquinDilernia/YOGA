import { useMemo, useState } from 'react';
import { creativesApi } from '../../api.js';

const TYPE = { reel: 'Reel', post: 'Post', carousel: 'Carrusel' };

// Posts y reels ya publicados en Instagram, para promocionarlos como anuncio (suman sus likes y comentarios).
// No se elige el conjunto: el agente decide dónde va y lo deja para aprobar.
export default function IgPosts({ token, store, ready, agentReady, running, pending, onAsk, onGoToPending, onError }) {
  const api = useMemo(() => creativesApi(token, store), [token, store]);
  const [posts, setPosts] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [asked, setAsked] = useState(null);

  // Propuestas del agente que esperan aprobación, por post
  const proposed = useMemo(() => {
    const m = new Map();
    for (const d of pending ?? []) if (d.tool === 'promote_ig_post' && d.input?.ig_media_id) m.set(d.input.ig_media_id, d.input);
    return m;
  }, [pending]);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setPosts((await api.igPosts()).posts);
    } catch (err) {
      if (err.unauthorized) onError(err);
      else setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const ask = async (id) => {
    setAsked(id);
    await onAsk(id);
  };

  return (
    <section>
      <div className="section-head">
        <h3 className="section-title">Promocionar posts de Instagram</h3>
        {ready && (
          <button className="btn" onClick={load} disabled={loading}>
            {loading ? 'Cargando…' : posts ? 'Actualizar' : 'Ver posts'}
          </button>
        )}
      </div>
      {!ready ? (
        <p className="muted section-hint">
          Se habilita cuando esté conectada la cuenta de Meta y la cuenta de Instagram en Ajustes.
        </p>
      ) : (
        <p className="muted section-hint">
          Elegí el post y el agente decide en qué conjunto va y a qué página lleva. Queda en “Para aprobar”. El anuncio
          usa el post original (conserva likes y comentarios) y le suma un botón hacia la tienda.
        </p>
      )}
      {error && <div className="alert">{error}</div>}
      {posts?.length === 0 && <p className="muted">No hay posts en la cuenta.</p>}
      {posts?.length > 0 && (
        <div className="ig-grid">
          {posts.map((p) => {
            const proposal = proposed.get(p.id);
            return (
              <div key={p.id} className="card ig-post">
                <a href={p.permalink} target="_blank" rel="noreferrer" className="ig-thumb">
                  {p.thumbnail ? <img src={p.thumbnail} alt="" loading="lazy" /> : <span className="muted">Sin vista previa</span>}
                  <span className="tag">{TYPE[p.type] || p.type}</span>
                </a>
                <div className="ig-body">
                  <small className="muted">
                    {new Date(p.timestamp).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' })} · ♥ {p.likes} · 💬{' '}
                    {p.comments}
                    {p.reach != null && ` · alcance ${p.reach}`}
                  </small>
                  <p className="ig-caption">{p.caption || <span className="muted">Sin texto</span>}</p>
                  {p.promotedIn.length > 0 && (
                    <small className="note">Ya promocionado en: {p.promotedIn.map((x) => x.adset_name || x.adset_id).join(', ')}</small>
                  )}
                  {proposal ? (
                    <small className="note">
                      El agente propone ponerlo en {proposal.adset_name || proposal.adset_id}.{' '}
                      <button className="btn small ghost" onClick={onGoToPending}>
                        Ver para aprobar
                      </button>
                    </small>
                  ) : running && asked === p.id ? (
                    <small className="muted">El agente está eligiendo dónde ponerlo…</small>
                  ) : (
                    <button className="btn small" onClick={() => ask(p.id)} disabled={!agentReady || running}>
                      Promocionar
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
