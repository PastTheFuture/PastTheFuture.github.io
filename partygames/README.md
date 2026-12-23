# Party Games

A sortable, filterable list of party games. Everything on the page comes from **GamesList.csv**.
To change the list, change that file. You never need to touch the code.

## Put it online (one time)

This goes in its own folder inside an existing GitHub Pages site. No other page has to change.

1. On your computer, make a folder named `partygames`. Copy in `index.html`, `style.css`, `app.js`, `GamesList.csv` and the `images` folder.
2. On the main page of your site's repository, choose **Add file > Upload files** and drag the whole `partygames` folder in. Click **Commit changes**.
3. After a few minutes the page is at `https://YOUR-USERNAME.github.io/partygames/`.

## Update games and ratings

**Small change, in the browser:** open `GamesList.csv` on GitHub, click the pencil icon, edit, and commit.

**Bigger change, in Excel:** open `GamesList.csv` in Excel, edit, and save it as a CSV (choose **CSV UTF-8** if asked).
Then open the `partygames` folder on GitHub and upload it there with the same file name. It replaces the old one.
New pictures go in `partygames/images` the same way.

The site updates a minute or two after you commit.

`GamesList.xlsx` is the original spreadsheet. The site doesn't read it, and it doesn't have the new columns.

## Columns

| Column | What to put in it |
| --- | --- |
| Owned | `TRUE` or `FALSE` |
| Name | The game's name (required). Must be different for every row, because votes are matched by it. |
| Game | Only for games listed more than once, like the same game on two websites. Give each version the same text here and their Group Ratings are combined. Otherwise leave it empty. |
| Tags | Tags separated by commas. New tags show up in the filter by themselves. The first three show in the list and the rest when the game is opened, so put the most important ones first. |
| Store Page, Steam Store | Full web addresses |
| Min Players, Max Players | A number. `8+` means no upper limit. |
| Est. Duration | Like `15min`, `1hr` or `30min-1hr` |
| Public Rating, Jesse Rating | 0 to 10. Group ratings aren't in this file; they come from friends' votes (see below). |
| Pack (Jackbox) | Roman numeral or any name. Leave it empty for other games. The "Not Jackbox" filter shows games with no pack and no jackboxgames.com store page. |
| Personal Comments | Shown when the game is opened. Anyone visiting the site can read these. |
| Rating Source | Where a public rating came from (optional) |
| Description | Shown when the game is opened |
| Images | See below |

- Descriptions and personal comments can have links: type `<a href="https://example.com">link text</a>`, or just paste a web address.
- Unknown values can be left empty, or be `?` or `—`.
- Any column whose name ends in "Rating" gets its own column on the page, so you can add `Sam Rating`.

## Friends' ratings

Every opened game has a **Rate this game** button that opens a Google Form with the game's name filled in.
To use a different form, change `RATING_FORM` at the top of `app.js`.

The site can show the averages and vote counts by itself:

1. In the form's linked Google Sheet, add a tab named `Averages` with columns called `Game`, `Average`, `Votes`, `Good` and `Bad`, one row per game name. `Good` and `Bad` count the votes on that website, and only show when the game is opened.
2. Choose **File > Share > Publish to web**. Pick the `Averages` tab (not "Entire document", which would make voters' names public) and **Comma-separated values (.csv)**, then **Publish**.
3. Put the link in `VOTES_SHEET` at the top of `app.js`.

A game with votes shows the votes' average in the **Group** column. A game without votes shows a dash.
Google can take several minutes to pass new votes on to the site.

## Pictures

Put one or more pictures in the **Images** column, separated by ` | `. Each can be:

- **A web address.** On a store page, right-click a screenshot and choose **Copy image address**.
- **Your own file.** Upload it to the `images` folder and type just its name, for example `gartic1.png | gartic2.png`. Capital letters must match.

If the column is empty and the game has a Steam link, its Steam banner is used when Steam has one.

## Preview before uploading

Double-click `index.html`. Browsers don't let a page opened this way read other files, so it will ask you to choose `GamesList.csv`.