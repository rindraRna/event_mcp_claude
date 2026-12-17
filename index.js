export function total(articles) {
    return articles.reduce(
        (somme, article) => somme + article.prix * article.quantite, 0
    );
}

export function fraisDeLivraison(montant) {
    return montant >= 50 ? 0 : 5;
}