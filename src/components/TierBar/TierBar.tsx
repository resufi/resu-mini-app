import type { TierState } from "../../hooks/useTier.ts";
import { useEffect, useId, useRef } from "react";
import { POINTS_PER_USD_DAY, STARTER, TIERS } from "../../lib/tiers.ts";
import css from "./TierBar.module.css";
import { t } from "../../i18n/index.ts";

function TierInfo({ current }: { current: string | null }) {
	const id = useId();
	const pop = useRef<HTMLDivElement>(null);

	// Lock page scroll while the tiers popover is open, so the page behind it
	// doesn't move under the finger.
	useEffect(() => {
		const el = pop.current;
		if (!el) return;
		const root = document.documentElement;
		const lock = (on: boolean) => {
			root.style.overflow = on ? "hidden" : "";
			document.body.style.overflow = on ? "hidden" : "";
		};
		const onToggle = (e: Event) => lock((e as ToggleEvent).newState === "open");
		el.addEventListener("toggle", onToggle);
		return () => {
			el.removeEventListener("toggle", onToggle);
			lock(false);
		};
	}, []);

	return (
		<>
			<button
				type="button"
				className={css.info}
				{...({ popovertarget: id } as object)}
				aria-label={t("All tiers")}
				title={t("All tiers")}
			>
				<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
					<circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
					<path d="M8 7.2v4M8 4.6v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
				</svg>
			</button>
			<div ref={pop} id={id} {...({ popover: "auto" } as object)} className={css.pop}>
				<div className={css.popHead}>
					<p className={css.popTitle}>{t("Tiers")}</p>
					<button
						type="button"
						className={css.close}
						{...({ popovertarget: id, popovertargetaction: "hide" } as object)}
						aria-label={t("Close")}
					>
						<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
							<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
						</svg>
					</button>
				</div>
				<table className={css.popTable}>
					<thead>
						<tr>
							<th>{t("Tier")}</th>
							<th>{t("Deposit from")}</th>
							<th>{t("Points / day")}</th>
						</tr>
					</thead>
					<tbody>
						{TIERS.map((x) => (
							<tr key={x.id} className={x.id === current ? css.popOn : undefined}>
								<td>{x.name}</td>
								<td className="num">${x.at.toLocaleString("en-US")}</td>
								<td className="num">{Math.round(x.at * POINTS_PER_USD_DAY * x.boost).toLocaleString("en-US")}</td>
							</tr>
						))}
					</tbody>
				</table>
				<p className={css.popNote}>{t("At the tier's minimum deposit. Every $1 earns 1 point a day, and higher tiers multiply it.")}</p>
			</div>
		</>
	);
}

function note(state: TierState) {
  const goal = (have: number, next: { at: number; name: string }) => (
    <>
      {have}/<span className={css.goal}>{next.at}</span> <span className={css.to}>{t("to {tier}", { tier: next.name })}</span>
    </>
  );
  if (!state.connected) return goal(0, { at: 100, name: "Novice" });
  if (state.loading || state.deposited === null) return t("Reading your deposits");
  const { next } = state.progress;
  if (!next) return t("Top tier reached");
  return goal(Math.floor(state.deposited), next);
}

export const TierBar = ({
  state,
  plain = false,
  onConnect,
}: {
  state: TierState;
  plain?: boolean;
  /** Opens the wallet connect modal; without it the prompt is just a label. */
  onConnect?: () => void;
}) => {
  const { tier, ratio } = state.progress;
  const known = state.connected && !state.loading && state.deposited !== null;
  const locked = !state.connected;

  return (
    <section
      className={`${css.wrap} ${locked ? css.locked : ""} ${plain ? css.plain : ""}`}
      aria-label={t("Your tier")}
      data-tier
    >
      {locked &&
        (onConnect ? (
          <button type="button" className={css.overlay} onClick={onConnect}>
            <span className={css.cta}>{t("Connect your wallet")}</span>
          </button>
        ) : (
          <div className={`${css.overlay} ${css.static}`}>
            <span className={css.cta}>{t("Connect your wallet")}</span>
          </div>
        ))}
      <div className={css.body} aria-hidden={locked || undefined}>
        <header className={css.head}>
          <span className={css.name}>
            <span className={css.caption}>{t("Tier")}</span>
            {tier?.name ?? STARTER}
            <TierInfo current={tier?.id ?? null} />
          </span>
          <span className={css.note}>{note(state)}</span>
        </header>

        <div
          className={css.track}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={known ? Math.round(ratio * 100) : 0}
          aria-valuetext={t("{tier}, {pct} percent to the next tier", { tier: tier?.name ?? STARTER, pct: Math.round(ratio * 100) })}
        >
          <div
            className={css.fill}
            style={{
              transform: `scaleX(${known ? ratio : 0})`,
            }}
          />
        </div>
      </div>
    </section>
  );
};
