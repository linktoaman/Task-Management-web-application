export default function SignIn() {
  return (
    <section className="entry" aria-labelledby="entry-title">
      <div>
        <p className="eyebrow">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <rect x="5" y="10" width="14" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3" />
          </svg>
          Private workspace
        </p>
        <h1 id="entry-title">One place for your work tasks.</h1>
        <p className="entry-copy">Keep track of what’s next with a private list of your work tasks.</p>
        <a className="button button-primary" href="/auth/sign-in">Sign in with your company account</a>
      </div>
      <div className="entry-art" aria-hidden="true">
        <svg viewBox="0 0 420 280" fill="none" focusable="false">
          <circle cx="210" cy="142" r="108" fill="#406452" />
          <circle cx="210" cy="142" r="128" stroke="#82a18f" strokeOpacity=".45" />
          <path d="M87 72h24m-12-12v24m219 117h24m-12-12v24" stroke="#d4dcca" strokeWidth="2" />
          <g transform="rotate(-8 210 140)">
            <rect x="145" y="53" width="140" height="187" rx="12" fill="#264837" />
            <rect x="137" y="46" width="140" height="187" rx="12" fill="#fcf8ec" />
            <path d="M183 46a10 10 0 0 1 10-10h28a10 10 0 0 1 10 10v12h-48z" fill="#9eba9b" />
            <path d="M191 96h57m-57 34h57m-57 34h57m-57 34h41"
              stroke="#899f8d" strokeWidth="4" strokeLinecap="round" />
            <g stroke="#355a43" strokeWidth="2" strokeLinejoin="round">
              <rect x="160" y="88" width="16" height="16" rx="3" />
              <rect x="160" y="122" width="16" height="16" rx="3" />
              <rect x="160" y="156" width="16" height="16" rx="3" />
              <rect x="160" y="190" width="16" height="16" rx="3" />
              <path d="m163 95 4 4 6-7m-10 37 4 4 6-7" />
            </g>
          </g>
        </svg>
      </div>
    </section>
  );
}
