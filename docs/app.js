const btnCharger = document.getElementById("btnCharger");
const info = document.getElementById("info");
const controls = document.getElementById("controls");

function recevoirMorceau(morceau){
    info.textContent = morceau.artist.name + " - " + morceau.title;
    controls.src = morceau.preview;
}

btnCharger.addEventListener("click", () => {
    const script = document.createElement("script");
    script.src = "https://api.deezer.com/track/3135556?output=jsonp&callback=recevoirMorceau";
    document.body.appendChild(script);
}
)