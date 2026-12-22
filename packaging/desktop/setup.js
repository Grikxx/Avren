document.querySelector("form").onsubmit = (e) => {
  e.preventDefault();
  const input = document.querySelector("input");
  const url = new URL(input.value);
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname))
    )
  ) {
    input.setCustomValidity("Enter an HTTPS origin, without a path.");
    input.reportValidity();
    return;
  }
  location.href = "avren://connect?address=" + encodeURIComponent(url.origin);
};
document.querySelector("input").oninput = (e) => e.target.setCustomValidity("");

document.querySelector("#back").onclick = () => {
  location.href = "avren://back";
};
