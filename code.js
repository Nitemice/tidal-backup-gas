const baseUrl = "https://openapi.tidal.com/v2";

// Profile URLs
const profileUrl = baseUrl + "/users/me";

// Collections URLs
const savedArtistsUrl = baseUrl + "/userCollectionArtists/me/relationships/items?include=items";
const savedAlbumsUrl = baseUrl + "/userCollectionAlbums/me/relationships/items?include=items,items.artists";
const savedTracksUrl = baseUrl + "/userCollectionTracks/me/relationships/items?include=items,items.artists,items.albums";
const savedVideosUrl = baseUrl + "/userCollectionVideos/me/relationships/items?include=items,items.artists,items.albums";

const collectionsFolder = "library";

// Playlist URLs
const playlistsUrl = baseUrl + "/userCollectionPlaylists/me"; // /relationships/items";

function callApi(url, options)
{
    do
    {
        var response = UrlFetchApp.fetch(url, options);

        // Check if response was successful
        if (response.getResponseCode() == 200)
        {
            return response;
        }

        var headers = response.getHeaders();
        if (headers.hasOwnProperty("Retry-After"))
        {
            Logger.log("Sleeping for " + headers["Retry-After"] + " secs");
            Utilities.sleep(headers["Retry-After"] * 1000);
        }
        else
        {
            // We're expecting an error at this point, but just return it to crash out
            Logger.log(headers);
            return response;
        }
    } while (true);
}

function getData(accessToken, url, getAllPages = false)
{
    var headers = {
        "Authorization": "Bearer " + accessToken,
        "Content-Type": "application/json"
    };

    var options = {
        "muteHttpExceptions": true,
        "headers": headers
    };

    var firstPageResp = callApi(url, options);
    var firstPage = firstPageResp.getContentText();

    // Bail out if we only wanted the first page
    if (!getAllPages)
    {
        return firstPage;
    }

    // Put first page in array for return with following pages
    var data = [firstPage];

    var pageObj = JSON.parse(firstPage);
    // Strip any outer shell, if there is one
    if (Object.values(pageObj).length == 1)
    {
        pageObj = Object.values(pageObj)[0];
    }

    // Retrieve URL for next page
    var nextPageUrl = pageObj.links.next;
    while (nextPageUrl)
    {
        // Retrieve the next page
        var nextPageResp = callApi(baseUrl + nextPageUrl, options);
        nextPage = nextPageResp.getContentText();
        data.push(nextPage);

        // Retrieve URL for next page
        pageObj = JSON.parse(nextPage);
        // Strip any outer shell, if there is one
        if (Object.values(pageObj).length == 1)
        {
            pageObj = Object.values(pageObj)[0];
        }
        nextPageUrl = pageObj.links.next;
    }

    return data;
}


function collateResources(resources)
{
    var out = {};

    resources.forEach(element =>
    {
        // Set up resource types
        let type = element.type;
        if (!out.hasOwnProperty(type))
        {
            out[type] = {}
        }

        let id = element.id;
        if (!out[type].hasOwnProperty(id))
        {
            out[type][id] = element;
        }
        else
        {
            out[type][id] = {
                ...out[type][id],
                ...element
            };
        }
    });

    return out;
}

function resolveResource(accessToken, resourceObj)
{
    var resourceUrl = baseUrl + "/" + resourceObj.type + "/" + resourceObj.id;
    var resourceData = getData(accessToken, resourceUrl);
    resourceData = JSON.parse(resourceData);
    return resourceData.data;
}

function backupProfile()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Retrieve data
    var data = getData(accessToken, profileUrl);

    // Save to disk
    common.updateOrCreateJsonFile(config.backupDir, "profile.json", data);
}

function backupSavedArtists()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Retrieve data
    var rawData = getData(accessToken, savedArtistsUrl, true);

    // Fold array of responses into single structure
    var includedData = common.collateArrays("included", rawData);
    var basicData = common.collateArrays("data", rawData);

    // Append extra data from basic response into item data
    var data = collateResources(includedData.concat(basicData));
    data = Object.values(data["artists"]);

    // Sort artists by name
    data.sort((first, second) =>
    {
        if (first.attributes.name < second.attributes.name)
        {
            return -1;
        }
        if (first.attributes.name > second.attributes.name)
        {
            return 1;
        }

        // names must be equal
        return 0;
    });

    // Make a folder for files
    var backupFolder = common.findOrCreateFolder(config.backupDir, collectionsFolder).getId();

    // Save to disk
    var filename = "artists";
    if (config.outputFormat.includes("raw"))
    {
        common.updateOrCreateJsonFile(backupFolder, filename + ".json", data);
    }
    if (config.outputFormat.includes("csv"))
    {
        var csvData = "name, id, popularity, date added\n";

        data.forEach(artist =>
        {
            var line = JSON.stringify(artist.attributes.name) + ",";
            line += artist.id + ",";
            line += artist.attributes.popularity + ",";
            line += artist.meta.addedAt;
            csvData += line + "\n"
        });

        common.updateOrCreateFile(backupFolder, filename + ".csv", csvData);
    }
}

function backupSavedAlbums()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Retrieve data
    var rawData = getData(accessToken, savedAlbumsUrl, true);

    // Fold array of responses into single structure
    var includedData = common.collateArrays("included", rawData);
    var basicData = common.collateArrays("data", rawData);

    // Append extra data from basic response into item data
    var data = collateResources(includedData.concat(basicData));

    // Make a folder for playlist files
    var backupFolder = common.findOrCreateFolder(config.backupDir, collectionsFolder).getId();

    // Save to disk
    var filename = "albums";
    if (config.outputFormat.includes("raw"))
    {
        common.updateOrCreateJsonFile(backupFolder, filename + ".json", data);
    }
    if (config.outputFormat.includes("csv"))
    {
        var csvData = "name, artists, id, date added\n";

        var albumData = Object.values(data["albums"]);
        albumData.forEach(album =>
        {
            var line = JSON.stringify(album.attributes.title) + ",";

            // Retrieve artists from sorted data
            var artistIds = common.collateValues("id", album.relationships.artists.data);
            var artists = artistIds.map(id => data["artists"][id].attributes.name).join(";");
            line += JSON.stringify(artists) + ",";

            line += album.id + ",";
            line += album.meta.addedAt;
            csvData += line + "\n"
        });

        common.updateOrCreateFile(backupFolder, filename + ".csv", csvData);
    }
}

function backupSavedTracks()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Retrieve data
    var rawData = getData(accessToken, savedTracksUrl, true);

    // Fold array of responses into single structure
    var includedData = common.collateArrays("included", rawData);
    var basicData = common.collateArrays("data", rawData);

    // Append extra data from basic response into item data
    var data = collateResources(includedData.concat(basicData));

    // Make a folder for playlist files
    var backupFolder = common.findOrCreateFolder(config.backupDir, collectionsFolder).getId();

    // Save to disk
    var filename = "likedTracks";
    if (config.outputFormat.includes("raw"))
    {
        common.updateOrCreateJsonFile(backupFolder, filename + ".json", data);
    }
    if (config.outputFormat.includes("csv"))
    {
        var csvData = "name, artist, album, id, date added\n";

        var trackData = Object.values(data["tracks"]);
        trackData.forEach(track =>
        {
            var line = JSON.stringify(track.attributes.title) + ",";

            // Retrieve artists from sorted data
            var artistIds = common.collateValues("id", track.relationships.artists.data);
            var artists = artistIds.map(id => data["artists"][id].attributes.name).join(";");
            line += JSON.stringify(artists) + ",";

            // Retrieve albums from sorted data
            var albumIds = common.collateValues("id", track.relationships.albums.data);
            var albums = albumIds.map(id => data["albums"][id].attributes.name).join(";");
            line += JSON.stringify(albums) + ",";

            line += track.id + ",";
            line += track.meta.addedAt;
            csvData += line + "\n"
        });

        common.updateOrCreateFile(backupFolder, filename + ".csv", csvData);
    }
}

function backupSavedVideos()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Retrieve data
    var rawData = getData(accessToken, savedVideosUrl, true);

    // Fold array of responses into single structure
    var includedData = common.collateArrays("included", rawData);
    var basicData = common.collateArrays("data", rawData);

    // Restructure data, sorted by resource type
    var collatedData = collateResources(includedData.concat(basicData));

    // Make a folder for files
    var backupFolder = common.findOrCreateFolder(config.backupDir, collectionsFolder).getId();

    // Save to disk
    var filename = "videos";
    if (config.outputFormat.includes("raw"))
    {
        common.updateOrCreateJsonFile(backupFolder, filename + ".json", collatedData);
    }
    if (config.outputFormat.includes("csv"))
    {
        var csvData = "id, title, artists, album, copyright, date released, date added\n";

        var videoData = Object.values(collatedData["videos"]);
        videoData.forEach(video =>
        {
            var line = video.id + ",";
            line += JSON.stringify(video.attributes.title) + ",";

            // Retrieve artists from sorted data
            var artistIds = common.collateValues("id", video.relationships.artists.data);
            var artists = artistIds.map(id => collatedData["artists"][id].attributes.name).join(";");
            line += JSON.stringify(artists) + ",";

            // Retrieve albums from sorted data
            var albumIds = common.collateValues("id", video.relationships.albums.data);
            var albums = albumIds.map(id => collatedData["albums"][id].attributes.name).join(";");
            line += JSON.stringify(albums) + ",";

            line += JSON.stringify(video.attributes.copyright.text) + ",";
            line += video.attributes.releaseDate + ",";
            line += video.meta.addedAt;
            csvData += line + "\n"
        });

        common.updateOrCreateFile(backupFolder, filename + ".csv", csvData);
    }
}

function backupPlaylists()
{
    // Retrieve auth
    var accessToken = retrieveAuth();

    // Make a folder for playlist files
    var backupFolder = common.findOrCreateFolder(config.backupDir, "playlists").getId();

    // Retrieve a list of all the playlists
    var params = "?limit=50";
    var allPlaylists = getData(accessToken, playlistsUrl + params, true);
    allPlaylists = common.collateArrays("items", allPlaylists, true);

    // Save a list of playlists, in original order (folder order)
    if (config.outputFormat.includes("raw"))
    {
        // Save the json file in the indicated Google Drive folder
        common.updateOrCreateJsonFile(backupFolder, "playlists.json", allPlaylists);
    }

    if (config.outputFormat.includes("csv"))
    {
        var csvData = "name, owner, uri, description\n";

        allPlaylists.forEach(list =>
        {
            var line = JSON.stringify(list.name) + ",";
            line += JSON.stringify(list.owner.display_name) + ",";
            line += list.uri + ",";
            line += JSON.stringify(list.description) + ",";
            csvData += line + "\n"
        });

        common.updateOrCreateFile(backupFolder, "playlists.csv", csvData);
    }

    // Retrieve a meta list of playlists for service purposes
    var metaListFile =
        common.findOrCreateFile(backupFolder, "meta.list.json", "{}");
    let metaList = common.getJsonFileContent(metaListFile);
    let killList = { ...metaList };

    // Iterate through the lists, retrieve & backup each one
    for (list of allPlaylists)
    {
        // Setup playlist filename
        var filename = list.name + "_" + list.id;
        filename = filename.replace(/[^a-z0-9_-]/gi, '_').toLowerCase();

        // Check if this playlist has been updated since last backup
        if (metaList[filename] &&
            metaList[filename].snapshotId == list.snapshot_id)
        {
            delete killList[filename];
            continue;
        }


        // Retrieve playlist tracks
        var tracks = getData(accessToken, list.tracks.href + params, true);
        tracks = common.collateArrays("items", tracks);
        list.tracks = tracks;

        if (config.outputFormat.includes("raw"))
        {
            // Save the json file in the indicated Google Drive folder
            common.updateOrCreateJsonFile(backupFolder, filename + ".json", list);
        }

        if (config.outputFormat.includes("csv"))
        {
            var csvData = "name, artist, album, track number, uri, date added\n";

            tracks.forEach(track =>
            {
                if (!track.track)
                {
                    return;
                }
                var line = JSON.stringify(track.track.name) + ",";
                track.track.artists.forEach(artist =>
                {
                    line += JSON.stringify(artist.name) + ";";

                });
                line = line.slice(0, -1) + ",";
                line += JSON.stringify(track.track.album.name) + ",";
                line += track.track.track_number + ",";
                line += track.track.uri + ",";
                line += track.added_at + ",";
                csvData += line + "\n"
            });

            common.updateOrCreateFile(backupFolder, filename + ".csv", csvData);
        }

        if (config.outputFormat.includes("xspf"))
        {
            var ns = XmlService.getNamespace("http://xspf.org/ns/0/");
            var root = XmlService.createElement("playlist", ns)
                .setAttribute("version", "1");
            root.addContent(
                common.xmlElement("creator", list.owner.display_name));
            root.addContent(common.xmlElement("annotation", list.description));
            root.addContent(common.xmlElement("title", list.name));
            root.addContent(common.xmlElement("location", list.external_urls.spotify));
            root.addContent(common.xmlElement("identifier", list.uri));

            var trackList = XmlService.createElement("trackList");

            tracks.forEach(track =>
            {
                if (!track.track)
                {
                    return;
                }
                var trackElement = XmlService.createElement("track");
                trackElement.addContent(common.xmlElement("identifier", track.track.uri));
                trackElement.addContent(common.xmlElement("title", track.track.name));

                var artists = "";
                track.track.artists.forEach(artist =>
                {
                    artists += artist.name + ";";

                });
                artists = artists.slice(0, -1);
                trackElement.addContent(common.xmlElement("creator", artists));

                if (track.track.album.name)
                {
                    trackElement.addContent(
                        common.xmlElement("album", track.track.album.name));
                }
                trackElement.addContent(
                    common.xmlElement("trackNum", track.track.track_number));
                trackElement.addContent(
                    common.xmlElement("meta", track.added_at)
                        .setAttribute("rel", "date_added"));
                if (track.track.external_urls.spotify)
                {
                    trackElement.addContent(
                        common.xmlElement("location", track.track.external_urls.spotify));
                }

                trackList.addContent(trackElement);
            });
            root.addContent(trackList);

            // Prepare XML for output
            var document = XmlService.createDocument(root);
            var output = XmlService.getPrettyFormat().format(document);
            common.updateOrCreateFile(backupFolder, filename + ".xspf", output);
        }

        // Update meta playlist list with new info
        metaList[filename] = {
            "id": list.id,
            "name": list.name,
            "snapshotId": list.snapshot_id
        };
        delete killList[filename];

        // Write the meta list, so we don't lose anything
        metaListFile.setContent(JSON.stringify(metaList));
    }

    // Delete playlists that no longer exist,
    // i.e. on the meta list, but not returned by the API
    if (config.removeMissingPlaylists && Object.keys(killList).length > 0)
    {
        for (const [filename, info] of Object.entries(killList))
        {
            common.deleteFile(backupFolder, filename + ".json");
            common.deleteFile(backupFolder, filename + ".csv");
            common.deleteFile(backupFolder, filename + ".xspf");

            // Remove the now-deleted file from the meta list
            delete metaList[filename];

            // Write the meta list, so we don't lose anything
            metaListFile.setContent(JSON.stringify(metaList));
        }
    }
}

function backupLibrary()
{
    backupSavedArtists();
    backupSavedTracks();
    backupSavedAlbums();
    backupSavedVideos();
}

function main()
{
    backupProfile();
    backupLibrary();
    backupPlaylists();
}