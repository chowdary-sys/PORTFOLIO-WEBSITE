// Footer year
document.getElementById("year").textContent = new Date().getFullYear();

// Nav shadow on scroll
const nav = document.getElementById("nav");
window.addEventListener("scroll", () => {
  if (window.scrollY > 8) nav.style.borderBottomColor = "rgba(176,138,78,0.35)";
  else nav.style.borderBottomColor = "";
});

// ---- Signature element: a small layered network diagram ----
// Purely decorative SVG generated at runtime: 4 layers of nodes with
// connecting edges, echoing "a network finding its weights."
(function buildNetworkDiagram() {
  const nodesGroup = document.querySelector(".net-nodes");
  const edgesGroup = document.querySelector(".net-edges");
  if (!nodesGroup || !edgesGroup) return;

  const layers = [3, 5, 5, 2]; // node counts per layer
  const width = 420, height = 420;
  const paddingX = 60, paddingY = 60;
  const layerX = layers.map((_, i) => paddingX + (i * (width - paddingX * 2)) / (layers.length - 1));

  const positions = layers.map((count, li) => {
    const gap = (height - paddingY * 2) / (count - 1 || 1);
    return Array.from({ length: count }, (_, ni) => ({
      x: layerX[li],
      y: count === 1 ? height / 2 : paddingY + ni * gap
    }));
  });

  const NS = "http://www.w3.org/2000/svg";

  // edges (only between adjacent layers, thinned for clarity)
  positions.slice(0, -1).forEach((layer, li) => {
    const nextLayer = positions[li + 1];
    layer.forEach((a) => {
      nextLayer.forEach((b, bi) => {
        if ((a.y + b.y) % 2 !== 0 && Math.random() > 0.55) return; // organic thinning
        const line = document.createElementNS(NS, "line");
        line.setAttribute("x1", a.x);
        line.setAttribute("y1", a.y);
        line.setAttribute("x2", b.x);
        line.setAttribute("y2", b.y);
        const isTeal = (li + bi) % 3 === 0;
        line.setAttribute("stroke", isTeal ? "rgba(94,148,138,0.35)" : "rgba(176,138,78,0.22)");
        line.setAttribute("stroke-width", "1");
        edgesGroup.appendChild(line);
      });
    });
  });

  // nodes
  positions.forEach((layer, li) => {
    layer.forEach((p, ni) => {
      const circle = document.createElementNS(NS, "circle");
      circle.setAttribute("cx", p.x);
      circle.setAttribute("cy", p.y);
      circle.setAttribute("r", li === 0 || li === layers.length - 1 ? 5 : 3.5);
      const isGold = (li + ni) % 2 === 0;
      circle.setAttribute("fill", isGold ? "#C9A063" : "#5E948A");
      circle.style.opacity = "0";
      circle.style.transition = `opacity 0.5s ease ${(li * 4 + ni) * 60}ms`;
      nodesGroup.appendChild(circle);
      requestAnimationFrame(() => { circle.style.opacity = "0.9"; });
    });
  });
})();
