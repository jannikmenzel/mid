export interface Shortcut {
  key: string;
  text: string;
}

export const USUAL = String.raw`al \alpha
be \beta
ga \gamma
Ga \Gamma
de \delta
De \Delta
ep \epsilon
ze \zeta
et \eta
th \theta
Th \Theta
io \iota
ka \kappa
la \lambda
La \Lambda
mu \mu
nu \nu
xi \xi
Xi \Xi
pi \pi
Pi \Pi
rh \rho
si \sigma
Si \Sigma
ta \tau
up \upsilon
Up \Upsilon
ph \phi
Ph \Phi
ch \chi
ps \psi
Ps \Psi
om \omega
Om \Omega
sq \sqrt{}
bi \binom{}{}
bb \mathbb{}
bf \mathbf{}
te \text{}
inf \infty
cd \cdot
qu \quad
ti \times`;

export function readShortcuts(text: string): Shortcut[] {
  return (text.trim() ? text : USUAL)
    .split("\n")
    .map((line) => /^\s*(\S+)\s+(\S.*?)\s*$/.exec(line))
    .filter((found) => found !== null)
    .map(([, key, text]) => ({ key, text }));
}

export const COMMANDS: string[] = String.raw`
\frac{}{} \dfrac{}{} \tfrac{}{} \sqrt{} \sqrt[]{} \binom{}{} \sum \prod \coprod \int \iint \iiint \oint \lim \limsup \liminf \max \min \sup \inf \arg \log \ln \lg \exp \sin \cos \tan \cot \sec \csc \arcsin \arccos \arctan \sinh \cosh \tanh \det \dim \ker \gcd \deg
\alpha \beta \gamma \Gamma \delta \Delta \epsilon \varepsilon \zeta \eta \theta \vartheta \Theta \iota \kappa \lambda \Lambda \mu \nu \xi \Xi \pi \Pi \rho \varrho \sigma \varsigma \Sigma \tau \upsilon \Upsilon \phi \varphi \Phi \chi \psi \Psi \omega \Omega
\cdot \times \div \pm \mp \circ \ast \star \bullet \oplus \ominus \otimes \odot \wedge \vee \cap \cup \bigcap \bigcup \bigwedge \bigvee \bigoplus \bigotimes \setminus \complement \uplus \sqcap \sqcup
\lt \gt \le \leq \ge \geq \leqslant \geqslant \nless \ngtr \nleq \ngeq \coloneqq \asymp \doteq \ll \gg \neq \ne \approx \equiv \cong \sim \simeq \propto \prec \succ \preceq \succeq \mid \nmid \parallel \perp \models \vdash \dashv \nvdash \vDash \top \bot
\in \notin \ni \subset \subseteq \subsetneq \supset \supseteq \supsetneq \emptyset \varnothing \forall \exists \nexists \neg \land \lor \implies \iff \therefore \because
\to \gets \mapsto \leftarrow \rightarrow \nrightarrow \nRightarrow \leftrightarrow \Leftarrow \Rightarrow \Leftrightarrow \longrightarrow \longmapsto \hookrightarrow \uparrow \downarrow \Uparrow \Downarrow \rightleftharpoons \xrightarrow{} \xleftarrow{}
\infty \partial \nabla \ell \hbar \Re \Im \aleph \angle \measuredangle \degree \prime \dagger \triangle \square \blacksquare \checkmark
\ldots \cdots \vdots \ddots \dots \quad \qquad \limits \nolimits \displaystyle \textstyle
\text{} \textbf{} \textit{} \texttt{} \mathbb{} \mathbf{} \mathcal{} \mathfrak{} \mathit{} \mathrm{} \mathsf{} \mathscr{} \boldsymbol{} \operatorname{}
\hat{} \widehat{} \bar{} \overline{} \underline{} \vec{} \dot{} \ddot{} \tilde{} \widetilde{} \overrightarrow{} \overbrace{} \underbrace{} \overset{}{} \underset{}{} \stackrel{}{} \boxed{} \cancel{} \substack{} \pmod{} \bmod \phantom{} \color{} \textcolor{}{} \tag{}
\left \right \big \Big \bigg \Bigg \langle \rangle \lfloor \rfloor \lceil \rceil \lbrace \rbrace \lvert \rvert \lVert \rVert \middle \hline`
  .trim()
  .split(/\s+/);

export const BLOCKS = ["pmatrix", "bmatrix", "vmatrix", "Vmatrix", "Bmatrix", "matrix", "smallmatrix", "cases", "align*", "align", "aligned", "gather*", "gathered"];
