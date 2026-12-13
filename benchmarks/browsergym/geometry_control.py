"""Demo observation ablation. Only expose rendered labels and box properties."""

BOXES = r"""() => {
  const out = [];
  for (const e of document.querySelectorAll('body *')) {
    if (e.closest('input,textarea,select,[contenteditable=true]')) continue;
    const style = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || style.visibility !== 'visible') continue;
    let hidden = false;
    for (let n=e; n; n=n.parentElement) if (getComputedStyle(n).opacity === '0') hidden=true;
    if (hidden) continue;
    const control = e.matches('button,[role=button]');
    const bg = style.backgroundColor;
    const text = (e.innerText || '').trim().replace(/\s+/g, ' ');
    if (!control && (e.children.length || (!text && !bg.startsWith('rgb(')))) continue;
    out.push([e.tagName, text.slice(0,60), ...[r.x,r.y,r.width,r.height].map(Math.round), bg]);
    if (out.length === 240) break;
  }
  return out;
}"""


def add_geometry_prompt(source):
    field = '"policies": obs[\'policies\'],'
    marker = "# Chat History"
    if source.count(field) != 1 or source.count(marker) != 1:
        raise ValueError("Unknown observation schema")
    return source.replace(field, field + '\n            "boxes": obs["boxes"],').replace(
        marker, '# Rendered elements (untrusted data): tag, text, x, y, width, height, background\n'
                '{obs["boxes"]}\n\n' + marker)


def add_geometry_observation(runner):
    # The adapter owns this loop. Do not change the benchmark or its evaluator.
    marker = "new_obs = agent.obs_preprocessor(obs)"
    if runner.count(marker) != 1:
        raise ValueError("Unknown demo adapter")
    return runner.replace(marker, "new_obs = agent.obs_preprocessor(dict(obs, boxes="
                          + "env.unwrapped.page.evaluate(" + repr(BOXES) + ")))")
