import css from "./HeroSkeleton.module.css";

export const FormSkeleton = () => (
	<div className={css.panel} aria-busy="true">
		<div className={css.line} style={{ width: "55%" }} />
		<div className={css.input} />
		<div className={css.button} />
		<div className={css.line} style={{ width: "70%" }} />
	</div>
);

export const DetailsSkeleton = () => (
	<div className={css.details} aria-hidden="true">
		<div className={css.line} style={{ width: "190px" }} />
	</div>
);
